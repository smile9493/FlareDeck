import { fetch, ProxyAgent } from 'undici';
import type { Dispatcher } from 'undici';
import { DeckError, type ApiClient, type ApiRequestOptions } from '../shared/client';
import type { Product } from '../shared/types';

const DEFAULT_BASE = 'https://api.cloudflare.com/client/v4';
const USER_AGENT = 'FlareDeck/0.1.0';

export function isValidProxy(value: string): boolean {
  if (!value.trim()) return true;
  try {
    const u = new URL(value);
    return ['http:', 'socks5:'].includes(u.protocol) && Boolean(u.hostname) && Boolean(u.port)
      && !u.username && !u.password && (u.pathname === '' || u.pathname === '/') && !u.search && !u.hash;
  } catch {
    return false;
  }
}

export class CloudflareClient implements ApiClient {
  readonly root: string;
  readonly base: string;
  readonly product?: Product;
  private secret: string;
  private proxy: string;
  private extraSecrets: string[];
  private dispatcher?: Dispatcher;

  constructor(opts: {
    accountID: string;
    secret: string;
    allowWrites: boolean;
    proxy?: string;
    base?: string;
    product?: Product;
    connectionMode?: boolean;
    extraSecrets?: string[];
  }) {
    this.accountID = opts.accountID;
    this.root = '/accounts/' + opts.accountID;
    this.secret = opts.secret;
    this.allowWrites = opts.allowWrites;
    this.proxy = opts.proxy?.trim() ?? '';
    this.base = (opts.base || DEFAULT_BASE).replace(/\/$/, '');
    this.product = opts.product;
    this.connectionMode = Boolean(opts.connectionMode);
    this.extraSecrets = opts.extraSecrets ?? [];
    if (this.proxy) {
      if (!isValidProxy(this.proxy)) throw new DeckError('代理格式应为 http://主机:端口 或 socks5://主机:端口');
      this.dispatcher = new ProxyAgent(this.proxy);
    }
  }

  private connectionMode: boolean;
  accountID: string;
  allowWrites: boolean;

  private buildUrl(method: string, path: string, query: Record<string, string | undefined> = {}): URL {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('?') || path.includes('#')) {
      throw DeckError.unexpected();
    }
    for (const seg of path.split('/')) {
      if (/%2e|%2f|%5c/i.test(seg)) throw DeckError.unexpected();
      let decoded = seg;
      try { decoded = decodeURIComponent(seg); } catch { throw DeckError.unexpected(); }
      if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) throw DeckError.unexpected();
    }
    const url = new URL(this.base + path);
    const baseUrl = new URL(this.base);
    if (url.protocol !== 'https:' || url.host !== baseUrl.host || url.username || url.password) {
      throw DeckError.unexpected();
    }
    if (!url.pathname.startsWith(baseUrl.pathname + '/')) throw DeckError.unexpected();
    const params: Record<string, string | undefined> = { ...query };
    if (method === 'GET' && !this.connectionMode && path === '/zones') params['account.id'] = this.accountID;
    const qs = Object.keys(params)
      .filter((k) => params[k] !== undefined)
      .sort()
      .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]!))
      .join('&');
    url.search = qs;
    return url;
  }

  async request(method: string, path: string, options: ApiRequestOptions = {}): Promise<Uint8Array> {
    const upper = method.toUpperCase();
    const analytics = !this.connectionMode && path === '/graphql' && upper === 'POST';
    if (upper !== 'GET' && !this.allowWrites && !analytics) throw DeckError.denied();
    const url = this.buildUrl(upper, path, options.query);
    const credential = this.secret;
    if (!credential.trim() || /[\r\n]/.test(credential)) throw new DeckError('请先配置对应的 API 密钥');

    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + credential,
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    };
    let body: Uint8Array | undefined;
    if (options.rawBody !== undefined) {
      body = typeof options.rawBody === 'string' ? new TextEncoder().encode(options.rawBody) : new Uint8Array(options.rawBody);
      headers['Content-Type'] = options.contentType || 'application/octet-stream';
    } else if (options.body !== undefined) {
      body = new TextEncoder().encode(JSON.stringify(options.body));
      headers['Content-Type'] = options.contentType || 'application/json';
    }

    let response;
    try {
      response = await fetch(url.toString(), {
        method: upper,
        headers,
        body: body as any,
        dispatcher: this.dispatcher,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err: any) {
      throw new DeckError(this.redact(`网络请求失败：${err?.cause?.message || err?.message || 'network error'}`), undefined, 'NETWORK');
    }

    const data = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder().decode(data);
    const contentType = response.headers.get('content-type') || '';
    const looksJson = contentType.includes('json') || /^[\s]*[{[]/.test(text);
    let parsed: any = null;
    if (looksJson) { try { parsed = JSON.parse(text); } catch { parsed = null; } }

    const errors = Array.isArray(parsed?.errors) ? parsed.errors : [];
    const ok = response.status >= 200 && response.status < 300 && parsed?.success !== false && (!errors.length || this.connectionMode);
    if (ok) return data;

    const first = errors[0] || {};
    const code = first.code !== undefined ? String(first.code) : String(response.status);
    let detail: string = first.message || parsed?.message || response.statusText || `HTTP ${response.status}`;
    detail = this.redact(detail).slice(0, 220);
    if (analytics && (response.status === 200 || response.status === 403)) {
      if (/does not have access to the path/i.test(detail)) {
        throw new DeckError('当前账户无法访问此统计数据集，请检查套餐和数据访问范围', response.status, code);
      }
      throw new DeckError(`统计查询失败 · ${detail}`, response.status, code);
    }
    switch (response.status) {
      case 401: throw new DeckError(`服务端验证失败（HTTP 401 · ${code}），请检查凭证是否有效`, 401, code);
      case 403: throw new DeckError(`服务端授权失败（HTTP 403 · ${code}），请检查 Token 权限和资源范围`, 403, code);
      case 429: throw new DeckError('请求过于频繁，请稍后重试 (Rate limit reached)', 429, code);
      default: throw new DeckError(`${code} · ${detail}`, response.status, code);
    }
  }

  private redact(text: string): string {
    let out = text;
    for (const s of [this.secret, ...this.extraSecrets].filter(Boolean).sort((a, b) => b.length - a.length)) {
      out = out.split(s).join('•••');
    }
    return out;
  }

  async json<T = any>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
    const bytes = await this.request(method, path, { body, query });
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'result')) {
      return parsed.result as T;
    }
    return parsed as T;
  }

  async verify(): Promise<{ tokenId: string; status: string }> {
    let token: any;
    try {
      token = await this.json('GET', '/user/tokens/verify');
    } catch (err: any) {
      if (err instanceof DeckError && [400, 401, 403, 404].includes(err.status ?? 0)) {
        token = await this.json('GET', this.root + '/tokens/verify');
      } else throw err;
    }
    if (String(token?.status).toLowerCase() !== 'active') {
      throw new DeckError('Token 未激活，请检查有效期 (Token inactive)');
    }
    return { tokenId: String(token.id ?? ''), status: String(token.status) };
  }
}
