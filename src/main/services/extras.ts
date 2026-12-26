import { DeckError } from '../../shared/client';
import { tokenDraftPayload } from '../../shared/tokenRules';
import type { PermissionGroup, Row, TokenDraftInput } from '../../shared/types';
import type { ApiClient } from '../../shared/client';
import {
  assertWrites, asRow, checkEnvelope, decodeJson, getEnvelope, isObj, pageFromEnvelope,
  requireNonEmpty, seg, toRows, unwrapResult,
} from './helpers';
import type { ServiceContext } from './types';

function emailBase(zoneId: unknown): string {
  return '/zones/' + seg(zoneId) + '/email/routing';
}

function ruleSourceFields(original: Row | undefined): Row {
  if (!original) return { source: 'api' };
  const source = original.source ?? 'api';
  if (source !== 'api' && !(source === 'wrangler' && original.owner_worker_tag)) {
    throw new DeckError('无法确认规则归属，请刷新 (Unable to verify rule ownership)');
  }
  const out: Row = { source };
  if (original.owner_worker_tag !== undefined && original.owner_worker_tag !== null) out.owner_worker_tag = original.owner_worker_tag;
  return out;
}

export const emailHandlers = {
  async overview(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('email');
    const base = emailBase(input.zoneId);
    const statusP = api.json('GET', base);
    const rulesP = api.json('GET', base + '/rules');
    const [statusR, dnsR, rulesR, catchR, addrR] = await Promise.allSettled([
      statusP,
      api.json('GET', base + '/dns'),
      rulesP,
      api.json('GET', base + '/rules/catch_all'),
      api.json('GET', api.root + '/email/routing/addresses', undefined, { per_page: '100' }),
    ]);
    if (statusR.status === 'rejected' && rulesR.status === 'rejected') throw statusR.reason;
    return {
      status: statusR.status === 'fulfilled' ? asRow(statusR.value) : {},
      dns: dnsR.status === 'fulfilled' ? toRows(dnsR.value) : [],
      rules: rulesR.status === 'fulfilled' ? toRows(rulesR.value) : [],
      catchAll: catchR.status === 'fulfilled' ? asRow(catchR.value) : {},
      addresses: addrR.status === 'fulfilled' ? toRows(addrR.value) : [],
    };
  },

  async saveRule(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('email');
    assertWrites(api);
    const base = emailBase(input.zoneId);
    const zone = await api.json('GET', '/zones/' + seg(input.zoneId));
    if (!isObj(zone) ||
      (zone.id && String(zone.id) !== String(input.zoneId)) ||
      String(zone.name ?? '').toLowerCase() !== String(input.zoneName ?? '').toLowerCase()) {
      throw DeckError.conflict();
    }
    if (isObj(zone.account) && zone.account.id && zone.account.id !== api.accountID) throw DeckError.conflict();

    const catchAll = Boolean(input.catchAll);
    const original = isObj(input.original) ? input.original : undefined;
    const draft = asRow(input.draft);
    if (catchAll && !original) throw DeckError.conflict();
    const originalId = original ? String(original.id || original.tag || '') : '';
    if (original && !catchAll && !originalId) throw DeckError.unexpected();

    const name = String(draft.name ?? '');
    if (name.length > 256) throw new DeckError('规则名称不能超过 256 个字符 (Rule name too long)');

    const body: Row = {
      ...ruleSourceFields(original),
      name,
      enabled: Boolean(draft.enabled),
    };
    if (catchAll) {
      body.matchers = [{ type: 'all' }];
    } else {
      const alias = String(draft.alias ?? '').trim();
      const parts = alias.split('@');
      if (parts.length !== 2 || !parts[0] || /\s/.test(parts[0]) ||
        parts[1].toLowerCase() !== String(input.zoneName).toLowerCase() || alias.length > 90) {
        throw new DeckError(`请填写 ${input.zoneName} 下的完整邮箱别名，最多 90 个字符 (Enter a full alias at ${input.zoneName})`);
      }
      body.matchers = [{ type: 'literal', field: 'to', value: alias }];
    }

    if (draft.action === 'drop') {
      body.actions = [{ type: 'drop' }];
    } else if (draft.action === 'forward' || draft.action === 'worker') {
      const value = String(draft.action === 'forward' ? draft.destination ?? '' : draft.worker ?? '').trim();
      if (!value || value.length > 90 || (draft.action === 'forward' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) {
        throw new DeckError(draft.action === 'forward'
          ? '请选择已验证的目的邮箱地址 (Enter a valid destination email)'
          : '请填写有效的 Worker 名称 (Enter a Worker name)');
      }
      body.actions = [{ type: draft.action, value: [value] }];
    } else {
      throw new DeckError('不支持的邮件规则动作 / Unsupported email rule action');
    }

    if (original && original.priority !== undefined && original.priority !== null && !catchAll) {
      body.priority = original.priority;
    }

    let target: string;
    let method: 'POST' | 'PUT';
    if (catchAll) {
      target = base + '/rules/catch_all';
      method = 'PUT';
    } else if (original) {
      target = base + '/rules/' + seg(originalId);
      method = 'PUT';
    } else {
      target = base + '/rules';
      method = 'POST';
    }

    const saved = asRow(await api.json(method, target, body));
    const savedId = String(saved.id || saved.tag || originalId || '');
    try {
      const verifyPath = catchAll ? base + '/rules/catch_all' : savedId ? base + '/rules/' + seg(savedId) : '';
      if (verifyPath) {
        const current = await api.json('GET', verifyPath);
        if (isObj(current) && Object.keys(current).length) return current;
      }
    } catch {
      // Return saved result when readback is unavailable.
    }
    return saved;
  },
};

function s3Bucket(value: unknown): string {
  const bucket = requireNonEmpty(value, '缺少存储桶名称 / Bucket is required');
  if (bucket.includes('/') || bucket === '.' || bucket === '..') throw new DeckError('无效的存储桶名称 / Invalid bucket');
  return bucket;
}

function s3Key(value: unknown): string {
  const key = requireNonEmpty(value, '缺少对象键 / Object key is required');
  if (key.startsWith('/') || key.startsWith('\\') || key.split('/').includes('..') || /[\r\n]/.test(key)) {
    throw new DeckError('无效的对象路径 / Invalid object key');
  }
  return key;
}

export const s3Handlers = {
  async list(ctx: ServiceContext, input: any) {
    return ctx.getS3().list(s3Bucket(input.bucket), input.prefix ?? '', input.continuation);
  },

  async upload(ctx: ServiceContext, input: any) {
    const filePath = requireNonEmpty(input.filePath, '缺少文件路径 / File path is required');
    const etag = await ctx.getS3().putFile(s3Bucket(input.bucket), s3Key(input.key), filePath);
    return { etag };
  },

  async download(ctx: ServiceContext, input: any) {
    const key = s3Key(input.key);
    const bytes = await ctx.getS3().getBytes(s3Bucket(input.bucket), key);
    const name = key.split('/').filter(Boolean).pop() || 'download.bin';
    return ctx.saveBinary(name, bytes);
  },

  async delete(ctx: ServiceContext, input: any) {
    await ctx.getS3().remove(s3Bucket(input.bucket), s3Key(input.key), input.etag);
    return true;
  },

  async presign(ctx: ServiceContext, input: any) {
    const method = input.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') throw new DeckError('预签名仅支持 GET 或 PUT / Only GET or PUT presign supported');
    const expires = Number(input.expires ?? 3600);
    if (!Number.isInteger(expires) || expires < 1 || expires > 604800) {
      throw new DeckError('预签名有效期应为 1–604800 秒 / Invalid presign expiration');
    }
    const url = ctx.getS3().presign(s3Bucket(input.bucket), s3Key(input.key), method, expires, input.publicUrl);
    return { url };
  },
};

export const aiHandlers = {
  async models(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('inference');
    const page = Math.max(1, Math.floor(Number(input.page) || 1));
    const perPage = Math.min(100, Math.max(1, Math.floor(Number(input.perPage) || 30)));
    const env = await getEnvelope(api, api.root + '/ai/models/search', {
      page: String(page),
      per_page: String(perPage),
      search: input.search ? String(input.search) : undefined,
    });
    return pageFromEnvelope(env, page, perPage);
  },

  async run(ctx: ServiceContext, input: any) {
    const api = ctx.getApi('inference');
    const model = requireNonEmpty(input.model, '请选择模型 / Model is required');
    const segments = model.split('/');
    if (segments.some((s) => !s || s === '.' || s === '..' || !/^@?[A-Za-z0-9._-]+$/.test(s))) {
      throw new DeckError('无效的模型名称 / Invalid model name');
    }
    const encoded = segments.map((s) => encodeURIComponent(s).replace(/%40/g, '@')).join('/');
    const res = await api.json('POST', `${api.root}/ai/run/${encoded}`, input.body ?? {});
    return isObj(res) ? res : { result: res };
  },
};

type TokenOwner = 'account' | 'user';
function tokenApi(ctx: ServiceContext, owner: TokenOwner): ApiClient {
  return ctx.getApi(owner === 'account' ? 'accountTokens' : 'userTokens');
}
function tokensBase(api: ApiClient, owner: TokenOwner): string {
  return (owner === 'account' ? api.root : '/user') + '/tokens';
}
function tokenOwner(value: unknown): TokenOwner {
  if (value !== 'account' && value !== 'user') throw new DeckError('无效的令牌归属 / Invalid token owner');
  return value;
}

async function fetchPermissionGroups(api: ApiClient, owner: TokenOwner): Promise<PermissionGroup[]> {
  const primary = `${tokensBase(api, owner)}/permission_groups`;
  const fallback = owner === 'account' ? `${api.root}/permission_groups` : '/user/permission_groups';
  let rows: Row[] | null = null;
  let lastErr: unknown;
  for (const path of [primary, fallback]) {
    try {
      const raw = decodeJson(await api.request('GET', path, { query: { per_page: '100' } }));
      checkEnvelope(raw);
      const value = unwrapResult(raw);
      if (Array.isArray(value) && value.length) {
        rows = toRows(value);
        break;
      }
      if (Array.isArray(value) && rows === null) rows = [];
    } catch (err) {
      lastErr = err;
    }
  }
  if (!rows) {
    if (lastErr) throw lastErr;
    throw DeckError.unexpected();
  }
  return rows
    .filter((r) => r.id && r.name && Array.isArray(r.scopes) && r.scopes.length > 0)
    .map((r) => ({
      id: String(r.id),
      name: String(r.name),
      category: String(r.category ?? ''),
      scopes: (r.scopes as unknown[]).map(String),
      selectable: r.is_selectable === true,
    }));
}

export const tokenHandlers = {
  async permissionGroups(ctx: ServiceContext, input: any) {
    const owner = tokenOwner(input.owner);
    return fetchPermissionGroups(tokenApi(ctx, owner), owner);
  },

  async list(ctx: ServiceContext, input: any) {
    const owner = tokenOwner(input.owner);
    const api = tokenApi(ctx, owner);
    const page = Math.max(1, Math.floor(Number(input.page) || 1));
    const perPage = Math.min(100, Math.max(1, Math.floor(Number(input.perPage) || 50)));
    const env = await getEnvelope(api, tokensBase(api, owner), {
      page: String(page),
      per_page: String(perPage),
      include_expired: 'true',
    });
    return pageFromEnvelope(env, page, perPage);
  },

  async save(ctx: ServiceContext, input: any) {
    const owner = tokenOwner(input.owner);
    const api = tokenApi(ctx, owner);
    assertWrites(api);
    const groups = await fetchPermissionGroups(api, owner);
    const body: Row = tokenDraftPayload(input.draft as TokenDraftInput, api.accountID, groups, owner);
    const base = tokensBase(api, owner);

    if (input.id) {
      const path = base + '/' + seg(input.id);
      if (isObj(input.snapshot)) {
        const current = await api.json('GET', path);
        if (!isObj(current)) throw DeckError.conflict();
        if (input.snapshot.modified_on != null && current.modified_on !== input.snapshot.modified_on) throw DeckError.conflict();
        for (const k of ['name', 'policies', 'condition', 'not_before', 'expires_on']) {
          if (input.snapshot[k] !== undefined && JSON.stringify(current[k] ?? null) !== JSON.stringify(input.snapshot[k] ?? null)) {
            throw DeckError.conflict();
          }
        }
        if (input.snapshot.status === 'active' || input.snapshot.status === 'disabled') body.status = input.snapshot.status;
      }
      const saved = await api.json('PUT', path, body);
      return { row: asRow(saved) };
    }
    const saved = asRow(await api.json('POST', base, body));
    const secret = typeof saved.value === 'string' && saved.value ? saved.value : undefined;
    return { row: saved, ...(secret ? { secret } : {}) };
  },

  async delete(ctx: ServiceContext, input: any) {
    const owner = tokenOwner(input.owner);
    const api = tokenApi(ctx, owner);
    assertWrites(api);
    if (!input.confirmation) throw new DeckError('请输入完整的令牌名称 / Type the full token name');
    const path = tokensBase(api, owner) + '/' + seg(input.id);
    const current = await api.json('GET', path);
    if (!isObj(current) || (current.name !== undefined && input.confirmation !== current.name)) {
      throw new DeckError('确认名称与令牌名称不一致 / Confirmation does not match token name');
    }
    await api.request('DELETE', path);
    return true;
  },

  async roll(ctx: ServiceContext, input: any) {
    const owner = tokenOwner(input.owner);
    const api = tokenApi(ctx, owner);
    assertWrites(api);
    const path = tokensBase(api, owner) + '/' + seg(input.id) + '/value';
    let res: any;
    try {
      res = await api.json('POST', path);
    } catch {
      res = await api.json('PUT', path);
    }
    const secret = typeof res === 'string' ? res : isObj(res) ? String(res.value ?? '') : '';
    if (!secret) throw new DeckError('请求已提交，但未收到密钥。请刷新令牌列表 / Token secret missing; refresh before retrying');
    return { secret };
  },
};
