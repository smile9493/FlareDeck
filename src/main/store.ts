import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudflareClient, isValidProxy } from './api';
import { DeckError, type ApiClient } from '../shared/client';
import { isHttpsOrigin, isProxyAddress, validateAccountInput } from '../shared/tokenRules';
import type {
  AccountInput, AppSettings, ConnectionInput, Integration, Product, WorkspaceView,
} from '../shared/types';
import type { InternalAccount, InternalConnection, InternalToken } from './services/types';

export interface Cipher {
  encrypt(data: Buffer): Buffer;
  decrypt(data: Buffer): Buffer;
}

export class AesFileCipher implements Cipher {
  private key: Buffer;
  constructor(dir: string) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const keyPath = path.join(dir, 'device.key');
    if (!fs.existsSync(keyPath)) {
      this.writeAtomic(keyPath, crypto.randomBytes(32), 0o600);
    }
    this.key = fs.readFileSync(keyPath);
    if (this.key.length !== 32) throw new DeckError('本地密钥文件异常 (Invalid device.key)');
  }
  private writeAtomic(target: string, data: Buffer, mode: number) {
    const tmp = target + '.' + crypto.randomUUID() + '.tmp';
    fs.writeFileSync(tmp, data, { mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
  }
  encrypt(data: Buffer): Buffer {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([c.update(data), c.final()]);
    return Buffer.concat([Buffer.from('aes1:'), iv, c.getAuthTag(), enc]);
  }
  decrypt(data: Buffer): Buffer {
    if (data.subarray(0, 5).toString() !== 'aes1:') throw new Error('bad prefix');
    const body = data.subarray(5);
    const d = crypto.createDecipheriv('aes-256-gcm', this.key, body.subarray(0, 12));
    d.setAuthTag(body.subarray(12, 28));
    return Buffer.concat([d.update(body.subarray(28)), d.final()]);
  }
}

interface PersistedWorkspace {
  accounts: InternalAccount[];
  selected: string | null;
  settings: AppSettings;
  demo: boolean;
  importedFrom?: string;
}

const DEFAULT_SETTINGS: AppSettings = { language: 'zh', theme: 'dark', appProxy: '', showApiTokens: false };
export const DEMO_ACCOUNT_ID = 'demo-flaredeck-account';

function toViewAccount(a: InternalAccount, appProxy: string): WorkspaceView['accounts'][number] {
  const connections: WorkspaceView['accounts'][number]['connections'] = {};
  for (const [k, c] of Object.entries(a.connections)) {
    if (!c) continue;
    const { secret, ...rest } = c;
    connections[k as Integration] = { ...rest, hasSecret: Boolean(secret) };
  }
  return {
    id: a.id,
    label: a.label,
    accountID: a.accountID,
    proxy: a.proxy,
    effectiveProxy: appProxy || a.proxy,
    tokens: a.tokens.map(({ secret, ...t }) => ({ ...t, hasSecret: Boolean(secret) })),
    connections,
  };
}

export function demoAccountView(): WorkspaceView['accounts'][number] {
  return {
    id: DEMO_ACCOUNT_ID,
    label: 'FlareDeck 演示账户 (Demo)',
    accountID: '0123456789abcdef0123456789abcdef',
    proxy: '',
    effectiveProxy: '',
    tokens: [{
      id: 'demo-token', label: 'Demo Token (内存可写)', writes: true, isDefault: true,
      allFeatures: true, products: [], hasSecret: true,
    }],
    connections: {
      r2: { accessKey: 'demo-access-key', origin: '', resource: '', observe: '', schedule: '', writes: true, hasSecret: true },
    },
  };
}

export class WorkspaceStore {
  private data: PersistedWorkspace = { accounts: [], selected: null, settings: { ...DEFAULT_SETTINGS }, demo: false };
  readonly configPath: string;
  private filePath: string;

  constructor(private opts: {
    dir: string;
    cipher: Cipher;
    env?: Record<string, string | undefined>;
    externalConfigPath?: string;
  }) {
    fs.mkdirSync(opts.dir, { recursive: true, mode: 0o700 });
    this.filePath = path.join(opts.dir, 'workspace.enc');
    this.configPath = path.join(opts.dir, 'config.json');
    this.load();
    this.applySeed();
  }

  private load() {
    if (!fs.existsSync(this.filePath)) return;
    const stat = fs.statSync(this.filePath);
    if (!stat.isFile() || stat.size > 4_194_304) throw new DeckError('本地配置文件大小异常');
    const buf = this.opts.cipher.decrypt(fs.readFileSync(this.filePath));
    const parsed = JSON.parse(buf.toString('utf8')) as PersistedWorkspace;
    this.data = {
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      selected: parsed.selected ?? null,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      demo: Boolean(parsed.demo),
      importedFrom: parsed.importedFrom,
    };
  }

  private save() {
    const bytes = Buffer.from(JSON.stringify(this.data), 'utf8');
    if (bytes.length > 4_000_000) throw new DeckError('配置过大');
    const tmp = this.filePath + '.' + crypto.randomUUID() + '.tmp';
    fs.writeFileSync(tmp, this.opts.cipher.encrypt(bytes), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.filePath);
  }

  private applySeed() {
    const env = this.opts.env ?? process.env;
    const ext = this.opts.externalConfigPath || path.join(os.homedir(), '.config', 'flaredeck', 'config.json');
    let raw: any = null;
    let source = '';
    const envAcc = env.FLAREDECK_ACCOUNT_ID || env.CF_ACCOUNT_ID;
    const envTok = env.FLAREDECK_API_TOKEN || env.CF_API_TOKEN;
    if (envAcc && envTok) {
      source = 'env:' + envAcc;
      raw = { accountID: envAcc, token: envTok, name: env.FLAREDECK_ACCOUNT_NAME || env.CF_ACCOUNT_NAME, allowWrites: (env.FLAREDECK_ALLOW_WRITES || env.CF_ALLOW_WRITES) === '1' };
    } else {
      for (const candidate of [ext, this.configPath]) {
        try {
          if (candidate && fs.existsSync(candidate)) {
            const stat = fs.statSync(candidate);
            if (!stat.isFile() || stat.size > 4_194_304) continue;
            const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
            const accountID = parsed.accountID || parsed.CF_ACCOUNT_ID;
            const token = parsed.token || parsed.CF_API_TOKEN;
            if (accountID && token) {
              source = 'file:' + candidate;
              raw = { accountID, token, name: parsed.name || parsed.CF_ACCOUNT_NAME || parsed.label, allowWrites: Boolean(parsed.allowWrites ?? parsed.CF_ALLOW_WRITES), proxy: parsed.proxy };
              break;
            }
          }
        } catch { /* ignore malformed external seed */ }
      }
    }
    if (!raw) return;
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(raw)).digest('base64');
    if (this.data.importedFrom === fingerprint) return;
    try {
      this.saveAccount({
        label: raw.name || 'Cloudflare',
        accountID: String(raw.accountID).trim().toLowerCase(),
        proxy: raw.proxy || '',
        tokens: [{ id: crypto.randomUUID(), label: 'Seed Token', secret: String(raw.token).trim(), writes: Boolean(raw.allowWrites), isDefault: true, allFeatures: true, products: [] }],
      }, true);
      this.data.importedFrom = fingerprint;
      this.save();
    } catch { /* invalid seed: keep existing workspace */ }
  }

  view(): WorkspaceView {
    if (this.data.demo) {
      return { accounts: [demoAccountView()], selected: DEMO_ACCOUNT_ID, settings: { ...this.data.settings }, demo: true };
    }
    return {
      accounts: this.data.accounts.map((a) => toViewAccount(a, this.data.settings.appProxy)),
      selected: this.data.selected,
      settings: { ...this.data.settings },
      demo: false,
    };
  }

  internalAccounts(): InternalAccount[] { return this.data.accounts; }
  settings(): AppSettings { return this.data.settings; }

  updateSettings(partial: Partial<AppSettings>): WorkspaceView {
    if (partial.appProxy !== undefined && !isProxyAddress(partial.appProxy)) {
      throw new DeckError('代理格式应为 http://主机:端口 或 socks5://主机:端口');
    }
    this.data.settings = { ...this.data.settings, ...partial };
    if (partial.theme && !['dark', 'light'].includes(partial.theme)) this.data.settings.theme = 'dark';
    if (partial.language && !['zh', 'en'].includes(partial.language)) this.data.settings.language = 'zh';
    this.save();
    return this.view();
  }

  setDemo(enabled: boolean): WorkspaceView {
    this.data.demo = enabled;
    this.save();
    return this.view();
  }

  saveAccount(input: AccountInput, fromSeed = false): WorkspaceView {
    const existing = input.id ? this.data.accounts.find((a) => a.id === input.id) : undefined;
    validateAccountInput(input, (tid) => Boolean(existing?.tokens.find((t) => t.id === tid)?.secret));
    if (this.data.demo) this.data.demo = false;

    const tokens: InternalToken[] = input.tokens.map((t) => {
      const old = existing?.tokens.find((x) => x.id === t.id);
      return {
        id: t.id || crypto.randomUUID(),
        label: t.label ?? '',
        secret: t.secret.trim() ? t.secret.trim() : (old?.secret || ''),
        writes: Boolean(t.writes),
        isDefault: Boolean(t.isDefault),
        allFeatures: Boolean(t.allFeatures),
        products: Array.isArray(t.products) ? t.products : [],
      };
    });
    const connections: InternalAccount['connections'] = fromSeed ? {} : { ...(existing?.connections || {}) };
    if (input.connections) {
      for (const [kind, c] of Object.entries(input.connections) as [string, ConnectionInput | undefined][]) {
        if (!c) continue;
        const old = existing?.connections[kind];
        const isEmpty = !c.accessKey.trim() && !c.secret.trim() && !old;
        if (isEmpty) { delete connections[kind]; continue; }
        connections[kind] = {
          secret: c.secret.trim() ? c.secret.trim() : (old?.secret || ''),
          accessKey: c.accessKey.trim(),
          origin: c.origin.trim(),
          resource: c.resource || '',
          observe: c.observe || '',
          schedule: c.schedule || '',
          writes: Boolean(c.writes),
        };
      }
    }
    const account: InternalAccount = {
      id: existing?.id || crypto.randomUUID(),
      label: input.label.trim(),
      accountID: input.accountID.trim().toLowerCase(),
      proxy: input.proxy?.trim() || '',
      tokens,
      connections,
    };
    if (account.proxy && !isValidProxy(account.proxy)) throw new DeckError('账户代理格式无效');
    for (const [kind, c] of Object.entries(connections)) {
      if (!c) continue;
      if ((kind === 'headscale' || kind === 'pangolin') && c.origin && !isHttpsOrigin(c.origin)) throw new DeckError('源地址必须是 HTTPS 根地址');
    }
    const idx = this.data.accounts.findIndex((a) => a.id === account.id);
    if (idx >= 0) this.data.accounts[idx] = account;
    else this.data.accounts.push(account);
    this.data.selected = account.id;
    this.save();
    return this.view();
  }

  deleteAccount(id: string): WorkspaceView {
    this.data.accounts = this.data.accounts.filter((a) => a.id !== id);
    if (this.data.selected === id) this.data.selected = this.data.accounts[0]?.id ?? null;
    if (!this.data.accounts.length) this.data.demo = false;
    this.save();
    return this.view();
  }

  selectAccount(id: string): WorkspaceView {
    if (this.data.demo) {
      if (id !== DEMO_ACCOUNT_ID) throw new DeckError('演示模式下只有演示账户');
      return this.view();
    }
    if (!this.data.accounts.some((a) => a.id === id)) throw new DeckError('账户不存在');
    this.data.selected = id;
    this.save();
    return this.view();
  }

  private activeAccounts(): InternalAccount[] {
    if (this.data.demo) {
      return [{
        id: DEMO_ACCOUNT_ID, label: 'FlareDeck 演示账户', accountID: '0123456789abcdef0123456789abcdef',
        proxy: '', connections: {},
        tokens: [{ id: 'demo-token', label: 'Demo', secret: 'demo-memory-token', writes: true, isDefault: true, allFeatures: true, products: [] }],
      }];
    }
    return this.data.accounts;
  }

  selectedAccountId(): string | null {
    if (this.data.demo) return DEMO_ACCOUNT_ID;
    return (this.data.accounts.find((a) => a.id === this.data.selected) || this.data.accounts[0])?.id ?? null;
  }

  resolveAccount(accountId?: string): InternalAccount {
    const list = this.activeAccounts();
    const target = (accountId ? list.find((a) => a.id === accountId) : null)
      || list.find((a) => a.id === this.selectedAccountId()) || list[0];
    if (!target) throw new DeckError('请先添加并选择一个账户 (Add an account first)');
    return target;
  }

  getApi(product?: Product, accountId?: string, demoFactory?: (acc: InternalAccount, secret: string, allowWrites: boolean) => ApiClient): ApiClient {
    const account = this.resolveAccount(accountId);
    if (this.data.demo && demoFactory) return demoFactory(account, 'demo-memory-token', true);
    const token = (product ? account.tokens.find((t) => !t.isDefault && t.products.includes(product)) : undefined)
      || account.tokens.find((t) => t.isDefault)
      || account.tokens[0];
    if (!token) throw new DeckError('请先为账户配置 API Token');
    const proxy = this.data.settings.appProxy || account.proxy;
    return new CloudflareClient({
      accountID: account.accountID,
      secret: token.secret,
      allowWrites: token.writes,
      proxy,
      product,
      extraSecrets: account.tokens.map((t) => t.secret),
    });
  }

  getS3Credentials(accountId?: string): { endpoint: string; accessKey: string; secretKey: string } {
    const account = this.resolveAccount(accountId);
    const c = account.connections.r2;
    if (this.data.demo) {
      return { endpoint: 'https://demo.r2.cloudflarestorage.com', accessKey: 'demo-access-key', secretKey: 'demo-secret-key' };
    }
    if (!c?.accessKey || !c.secret) throw new DeckError('请先在「账户与设置」中为该账户配置 R2 S3 凭证 (Access Key ID + Secret)');
    const origin = c.origin || `https://${account.accountID}.r2.cloudflarestorage.com`;
    if (!isHttpsOrigin(origin)) throw new DeckError('R2 S3 源地址必须是有效的 HTTPS 根地址');
    return { endpoint: origin.replace(/\/$/, ''), accessKey: c.accessKey, secretKey: c.secret };
  }
}
