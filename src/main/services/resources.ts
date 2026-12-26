import { DeckError } from '../../shared/client';
import { NO_PAGINATION, RESOURCE_SPECS, decodeResourcePage } from '../../shared/resources';
import type { ResourceSpec } from '../../shared/resources';
import type { ResourceKind, Row } from '../../shared/types';
import { assertWrites, decodeJson, isObj, matchesSubset, seg } from './helpers';
import type { ServiceContext } from './types';

const REVISION_KEYS = [
  'modified_at', 'modified_on', 'updated_on', 'updated_at', 'name', 'status', 'enabled', 'paused',
  'priority', 'content', 'proxied', 'pattern', 'script', 'production_branch', 'cache_ttl',
];
const SKIP_REVISION = new Set<ResourceKind>(['secrets', 'scripts', 'deployments', 'routeDeployments', 'routeVersions']);

function getSpec(kind: unknown): { kind: ResourceKind; spec: ResourceSpec } {
  const spec = RESOURCE_SPECS[kind as ResourceKind];
  if (!spec) throw new DeckError('不支持的资源类型 / Unsupported resource kind');
  return { kind: kind as ResourceKind, spec };
}

function basePathOf(spec: ResourceSpec, apiRoot: string, parent?: string, zoneId?: string): string {
  const base = spec.path(apiRoot, parent ?? '', zoneId ? seg(zoneId) : '');
  if (!base.startsWith('/') || base.startsWith('//')) throw DeckError.unexpected();
  return base;
}

function itemPathOf(spec: ResourceSpec, base: string, row: Row): string {
  return base + '/' + seg(spec.idOf(row));
}

function listQuery(kind: ResourceKind, spec: ResourceSpec, input: any): Record<string, string | undefined> {
  const query: Record<string, string | undefined> = { ...(spec.fixedQuery ?? {}) };
  for (const [k, v] of Object.entries(input.query ?? {})) {
    if (v !== undefined && v !== null) query[k] = String(v);
  }
  if (!NO_PAGINATION.has(kind)) {
    if (spec.cursorMode) {
      query.per_page = query.per_page ?? '50';
      if (input.cursor) query.cursor = String(input.cursor);
    } else {
      query.page = input.page !== undefined ? String(input.page) : (query.page ?? '1');
      query.per_page = query.per_page ?? (kind === 'pages' || kind === 'pageBuilds' ? '10' : '25');
    }
  }
  if (kind === 'workerDomains' && input.parent && !String(input.parent).includes('/') && !query.service) {
    query.service = String(input.parent);
  }
  return query;
}

async function verifyRevision(
  api: ReturnType<ServiceContext['getApi']>,
  kind: ResourceKind,
  spec: ResourceSpec,
  row: Row,
  target: string,
): Promise<void> {
  if (SKIP_REVISION.has(kind)) return;
  const current = await api.json('GET', target);
  if (!isObj(current)) throw DeckError.conflict();
  const expectedId = spec.idOf(row);
  if (expectedId && spec.idOf(current) !== expectedId) throw DeckError.conflict();
  if (row.id !== undefined && row.id !== null && current.id !== row.id) throw DeckError.conflict();
  for (const key of REVISION_KEYS) {
    if (row[key] !== undefined && row[key] !== null && current[key] !== row[key]) throw DeckError.conflict();
  }
}

export const resourceHandlers = {
  async list(ctx: ServiceContext, input: any) {
    const { kind, spec } = getSpec(input.kind);
    const api = ctx.getApi(spec.product);
    const base = basePathOf(spec, api.root, input.parent, input.zoneId);
    const page = Math.max(1, Math.floor(Number(input.page) || 1));
    const query = listQuery(kind, spec, input);
    let parsed: any;
    try {
      parsed = decodeJson(await api.request('GET', base, { query }));
      return decodeResourcePage(kind, parsed, page);
    } catch (err) {
      if (err instanceof DeckError) throw err;
      throw DeckError.unexpected();
    }
  },

  async save(ctx: ServiceContext, input: any) {
    const { kind, spec } = getSpec(input.kind);
    const api = ctx.getApi(spec.product);
    assertWrites(api);
    const row: Row | undefined = isObj(input.row) ? input.row : undefined;
    const method = row ? spec.update : spec.create;
    if (!method) throw DeckError.denied();
    const payload: Row = { ...(isObj(input.payload) ? input.payload : {}) };
    const base = basePathOf(spec, api.root, input.parent, input.zoneId);

    if (kind === 'zones' && !row) {
      if (isObj(payload.account) && payload.account.id && payload.account.id !== api.accountID) throw DeckError.conflict();
      payload.account = { id: api.accountID };
    }

    let target = base;
    if (row) {
      if (kind === 'workerDomains' || kind === 'secrets') {
        const key = kind === 'secrets' ? 'name' : 'hostname';
        if (payload[key] !== row[key]) throw DeckError.conflict();
      } else {
        target = itemPathOf(spec, base, row);
      }
      await verifyRevision(api, kind, spec, row, kind === 'workerDomains' ? itemPathOf(spec, base, row) : target);
    }

    if (kind === 'buckets' && row && payload.storageClass !== undefined) {
      const { storageClass, ...rest } = payload;
      const res = await api.json('PATCH', target, { ...rest, storage_class: storageClass });
      return { row: isObj(res) && Object.keys(res).length ? res : { ...row, ...rest, storage_class: storageClass } };
    }

    const response = await api.json(method, target, payload);
    let verified: Row | null = null;
    let notice: string | undefined;

    if (kind === 'gatewayDomains' && isObj(response) && response.cname_target) {
      notice = `请将该域名的 CNAME 指向 ${response.cname_target} (Point the domain’s CNAME to ${response.cname_target})`;
    }

    if (kind === 'workers' || kind === 'pages') {
      const identity = row ?? (isObj(response) ? response : {});
      const expectedName = payload.name ?? identity.name;
      const key = kind === 'workers' ? (identity.id ?? response?.id) : expectedName;
      try {
        if (!key) throw new Error('missing identity');
        const actual = await api.json('GET', base + '/' + seg(key));
        if (!isObj(actual) || !matchesSubset(payload, actual) ||
          (identity.id && actual.id !== identity.id) ||
          (expectedName && actual.name !== expectedName)) {
          notice = notice ?? '修改已提交，但未能核对结果，请刷新列表后检查。 (Submitted, but verification failed. Refresh to check.)';
        } else {
          verified = actual;
        }
      } catch {
        notice = notice ?? '修改已提交，但未能核对结果，请刷新列表后检查。 (Submitted, but verification failed. Refresh to check.)';
      }
    }

    const fallbackRow = isObj(response) && Object.keys(response).length ? response : row ?? (isObj(response) ? response : {});
    return { row: verified ?? fallbackRow, ...(notice ? { notice } : {}) };
  },

  async delete(ctx: ServiceContext, input: any) {
    const { spec } = getSpec(input.kind);
    const api = ctx.getApi(spec.product);
    assertWrites(api);
    if (!spec.canDelete) throw new DeckError('此资源不支持删除 / This resource cannot be deleted');
    const row = asRecord(input.row);
    const title = spec.title(row);
    if (!input.confirmation || !title || input.confirmation !== title) {
      throw new DeckError('请输入完整的名称以确认删除 / Type the full name to confirm deletion');
    }
    const base = basePathOf(spec, api.root, input.parent, input.zoneId);
    await api.request('DELETE', itemPathOf(spec, base, row));
    return true;
  },
};

function asRecord(value: unknown): Row {
  if (!isObj(value)) throw DeckError.unexpected();
  return value;
}
