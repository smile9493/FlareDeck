import { DeckError } from './client';
import type { AccountInput, TokenDraftInput, TokenPolicyInput } from './types';

export type PermissionScope = TokenPolicyInput['scope'];
export const SCOPE_VALUES: PermissionScope[] = [
  'com.cloudflare.api.account',
  'com.cloudflare.api.account.zone',
  'com.cloudflare.api.user',
];

export const unsupportedPolicyError = () =>
  new DeckError('此令牌含专用资源或未知策略，请在 Cloudflare 控制台修改 (Edit this token in Cloudflare dashboard)');

export function validHex32(value: string): boolean {
  return /^[0-9a-fA-F]{32}$/.test(value);
}

export function isProxyAddress(value: string): boolean {
  if (!value.trim()) return true;
  try {
    const u = new URL(value);
    return ['http:', 'socks5:'].includes(u.protocol) && Boolean(u.hostname) && Boolean(u.port)
      && !u.username && !u.password && (u.pathname === '/' || u.pathname === '') && !u.search && !u.hash;
  } catch {
    return false;
  }
}

export function isHttpsOrigin(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && Boolean(u.hostname) && !u.username && !u.password
      && (u.pathname === '' || u.pathname === '/') && !u.search && !u.hash;
  } catch {
    return false;
  }
}

export function validateAccountInput(input: AccountInput, hasExistingSecret: (id: string) => boolean = () => false): void {
  if (!input.label.trim() || !validHex32(input.accountID.trim())) {
    throw new DeckError('请输入名称和 32 位账户 ID (Enter a name and a 32-character hex account ID)');
  }
  if (input.proxy && !isProxyAddress(input.proxy)) {
    throw new DeckError('代理格式应为 http://主机:端口 或 socks5://主机:端口');
  }
  if (input.tokens.filter((t) => t.isDefault).length > 1) {
    throw new DeckError('只能设置一个默认 Token (Choose one default token)');
  }
  const used = new Set<string>();
  for (const token of input.tokens) {
    const secret = token.secret.trim();
    if (token.secret && /\s/.test(token.secret)) throw new DeckError('Token 不能包含空白字符');
    if (!secret && !hasExistingSecret(token.id)) throw new DeckError('请输入 Token 密钥 (Enter the token secret)');
    if (!((token.isDefault && token.allFeatures) || token.products.length > 0)) {
      throw new DeckError('请选择 Token 覆盖的功能 (Select token products)');
    }
    if (!token.isDefault) {
      for (const p of token.products) {
        if (used.has(p)) throw new DeckError('同一功能只能指定一个专用 Token (Duplicate dedicated product token)');
        used.add(p);
      }
    }
  }
  for (const [kind, c] of Object.entries(input.connections ?? {})) {
    if (!c) continue;
    if ((kind === 'headscale' || kind === 'pangolin') && !isHttpsOrigin(c.origin)) {
      throw new DeckError('请填写有效的 HTTPS 源地址（不带路径）');
    }
    if (kind === 'r2' && (c.accessKey || c.origin || c.secret) && !c.accessKey.trim()) {
      throw new DeckError('R2 S3 需要 Access Key ID');
    }
  }
}

export function policyPayload(policy: TokenPolicyInput, accountID: string, availableIds: Set<string>): Record<string, unknown> {
  if (!policy.permissions.length || policy.permissions.some((id) => !availableIds.has(id))) {
    throw new DeckError('请选择可用的权限组 (Select available permission groups)');
  }
  const resources: Record<string, unknown> = {};
  const prefix = policy.scope + '.';
  if (policy.target === 'everywhere') {
    if (policy.scope === 'com.cloudflare.api.user') throw unsupportedPolicyError();
    resources[prefix + '*'] = '*';
  } else if (policy.target === 'accountZones') {
    if (policy.scope !== 'com.cloudflare.api.account.zone' || !validHex32(accountID)) throw unsupportedPolicyError();
    resources['com.cloudflare.api.account.' + accountID] = { 'com.cloudflare.api.account.zone.*': '*' };
  } else {
    if (!policy.resources.length || policy.resources.some((id) => !validHex32(id))) {
      throw new DeckError('请选择有效的资源范围 (Choose valid resource IDs)');
    }
    if (policy.scope === 'com.cloudflare.api.user' && policy.resources.length !== 1) throw unsupportedPolicyError();
    if (policy.scope === 'com.cloudflare.api.account' && (policy.resources.length !== 1 || policy.resources[0] !== accountID)) {
      throw new DeckError('账户级策略范围必须指向当前账户');
    }
    for (const id of policy.resources) resources[prefix + id] = '*';
  }
  return {
    effect: policy.deny ? 'deny' : 'allow',
    resources,
    permission_groups: [...new Set(policy.permissions)].sort().map((id) => ({ id })),
  };
}

export function decodePolicy(row: Record<string, any>, accountID: string): TokenPolicyInput {
  const map = row?.resources;
  const effect = row?.effect;
  if (!map || typeof map !== 'object' || !['allow', 'deny'].includes(effect) || !Array.isArray(row.permission_groups) || !row.permission_groups.length) {
    throw unsupportedPolicyError();
  }
  const keys = Object.keys(map);
  const accZoneKey = 'com.cloudflare.api.account.' + accountID;
  const accZoneVal = JSON.stringify({ 'com.cloudflare.api.account.zone.*': '*' });
  let scope: PermissionScope;
  let target: TokenPolicyInput['target'];
  const resources: string[] = [];
  if (keys.length === 1 && keys[0] === accZoneKey && JSON.stringify(map[keys[0]]) === accZoneVal) {
    scope = 'com.cloudflare.api.account.zone';
    target = 'accountZones';
  } else {
    const first = keys[0];
    const dot = first?.lastIndexOf('.') ?? -1;
    const prefixScope = dot > 0 ? first.slice(0, dot) : '';
    if (!SCOPE_VALUES.includes(prefixScope as PermissionScope)) throw unsupportedPolicyError();
    scope = prefixScope as PermissionScope;
    if (keys.length === 1 && first === scope + '.*' && map[first] === '*' && scope !== 'com.cloudflare.api.user') {
      target = 'everywhere';
    } else {
      target = 'selected';
      const prefix = scope + '.';
      for (const key of keys) {
        const id = key.slice(prefix.length);
        if (!key.startsWith(prefix) || map[key] !== '*' || !validHex32(id)) throw unsupportedPolicyError();
        resources.push(id);
      }
    }
  }
  const permissions = row.permission_groups.map((g: RowLike) => String(g?.id ?? ''));
  if (permissions.some((id: string) => !id)) throw unsupportedPolicyError();
  return { id: crypto.randomUUID(), scope, target, resources, permissions, deny: effect === 'deny' };
}
type RowLike = Record<string, any>;

function isCidr(value: string): boolean {
  const [ip, prefix, extra] = value.split('/');
  if (extra !== undefined || prefix === undefined) return false;
  const bits = Number(prefix);
  if (!Number.isInteger(bits) || bits < 0 || bits > 128) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    return ip.split('.').every((n) => Number(n) >= 0 && Number(n) <= 255 && String(Number(n)) === n) && bits <= 32;
  }
  return /^[0-9a-fA-F:]+$/.test(ip) && ip.includes(':');
}

export function tokenDraftPayload(
  draft: TokenDraftInput,
  accountID: string,
  groups: { id: string; selectable: boolean; scopes: string[] }[],
  owner: 'account' | 'user',
): Record<string, unknown> {
  const name = draft.name.trim();
  if (name.length < 1 || name.length > 120) throw new DeckError('名称需为 1 到 120 个字符 (Name must be 1–120 characters)');
  if (!draft.policies.some((p) => !p.deny)) throw new DeckError('至少添加一条允许策略 (Add at least one allow policy)');
  const policies = draft.policies.map((p) => {
    const available = new Set(groups.filter((g) => g.selectable && g.scopes.includes(p.scope)).map((g) => g.id));
    return policyPayload(p, accountID, available);
  });
  const body: Record<string, unknown> = { name, policies };
  if (draft.starts) body.not_before = new Date(draft.starts).toISOString();
  if (draft.expires) {
    const exp = new Date(draft.expires).getTime();
    if (!Number.isFinite(exp) || exp <= Date.now() || (draft.starts && exp <= new Date(draft.starts).getTime())) {
      throw new DeckError('到期时间需晚于当前时间和生效时间');
    }
    body.expires_on = new Date(exp).toISOString();
  }
  const parseList = (s: string) => s.split(/[\s,]+/).filter(Boolean).map((entry) => {
    if (!isCidr(entry)) throw new DeckError('请填写有效的 IPv4 或 IPv6 CIDR 网段 (Invalid CIDR: ' + entry + ')');
    return entry;
  });
  const inc = parseList(draft.includeIPs);
  const exc = parseList(draft.excludeIPs);
  if (inc.length || exc.length) {
    const rule: Record<string, unknown> = {};
    if (inc.length) rule.in = inc;
    if (exc.length) rule.not_in = exc;
    body.condition = { 'request.ip': rule };
  }
  return body;
}

export function scheduleBody(expressions: string[]): { cron: string }[] {
  const values = expressions.map((s) => s.trim()).filter(Boolean);
  if (new Set(values).size !== values.length || !values.every((e) =>
    e.split(/\s+/).length === 5 && /^[0-9A-Za-z*/?,\-#LW\s]+$/.test(e) && e.length <= 256,
  )) {
    throw new DeckError('Cron 需为不重复的五段表达式 (Use distinct five-field Cron expressions)');
  }
  return values.map((cron) => ({ cron }));
}

export function trafficBody(first: string, second: string, percentage: number, message = ''): Record<string, unknown> {
  const uuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  if (!uuid(first) || !uuid(second) || first === second || !Number.isInteger(percentage) || percentage < 1 || percentage > 99 || message.length > 1000) {
    throw new DeckError('请选择两个不同版本并分配 1–99% 流量');
  }
  return {
    strategy: 'percentage',
    versions: [
      { version_id: first, percentage },
      { version_id: second, percentage: 100 - percentage },
    ],
    ...(message ? { annotations: { 'workers/message': message } } : {}),
  };
}
