import { beforeEach, describe, expect, it } from 'vitest';
import { handleServiceAction } from '../src/main/services';
import type { ServiceContext } from '../src/main/services/types';
import { DeckError } from '../src/shared/client';
import type { ApiClient, ApiRequestOptions } from '../src/shared/client';
import type { Row } from '../src/shared/types';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const ZONE_ID = '11111111111111111111111111111111';
const ZONE2_ID = '22222222222222222222222222222222';
const V1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const V2 = 'bbbbbbbb-2222-4222-8222-222222222222';

interface Call {
  method: string;
  path: string;
  body?: any;
  query?: Record<string, string | undefined>;
  rawBody?: unknown;
}

interface FakeState {
  zones: Row[];
  dns: Record<string, Row[]>;
  buckets: Row[];
  tunnels: Row[];
  schedules: Record<string, Row[]>;
  deployments: Record<string, Row[]>;
  emailRules: Record<string, Row[]>;
  tokens: Row[];
}

class FakeApi implements ApiClient {
  readonly accountID = ACCOUNT;
  readonly root = `/accounts/${ACCOUNT}`;
  readonly base = 'https://api.cloudflare.com/client/v4';
  allowWrites = true;
  calls: Call[] = [];
  nextId = 1;

  constructor(public state: FakeState) {}

  private envelope(result: unknown, resultInfo?: Row) {
    return { success: true, errors: [], messages: [], result, ...(resultInfo ? { result_info: resultInfo } : {}) };
  }

  private paginate(rows: Row[], query?: Record<string, string | undefined>) {
    const page = Number(query?.page) || 1;
    const perPage = Number(query?.per_page) || 25;
    const totalPages = Math.max(1, Math.ceil(rows.length / perPage));
    return {
      rows: rows.slice((page - 1) * perPage, page * perPage),
      info: { page, per_page: perPage, count: rows.length, total_count: rows.length, total_pages: totalPages },
    };
  }

  private route(method: string, path: string, options?: ApiRequestOptions): unknown {
    const query = options?.query;
    const body: any = options?.body;
    const state = this.state;
    if (path === '/graphql') {
      const ids = body?.variables?.zones ?? [];
      return { data: { viewer: { zones: ids.map((id: string) => ({ zoneTag: id, httpRequests1dGroups: [] })) } } };
    }
    const pgGroups = [
      { id: 'pg-acc', name: 'Account Settings Write', scopes: ['com.cloudflare.api.account'], is_selectable: true },
      { id: 'pg-zone', name: 'DNS Write', scopes: ['com.cloudflare.api.account.zone'], is_selectable: true },
    ];

    if (path === `/accounts/${ACCOUNT}/permission_groups` || path.endsWith('/tokens/permission_groups')) {
      return this.envelope(pgGroups);
    }

    if (path === '/zones' && method === 'GET') {
      const p = this.paginate(state.zones.filter((z) => !query?.['account.id'] || z.account?.id === query['account.id']), query);
      return this.envelope(p.rows, p.info);
    }
    if (path === '/zones' && method === 'POST') {
      const zone = { id: 'z' + this.nextId++, status: 'pending', paused: false, modified_on: '2026-01-01T00:00:00Z', ...body };
      state.zones.push(zone);
      return this.envelope(zone);
    }

    const zoneMatch = path.match(/^\/zones\/([^/]+)$/);
    if (zoneMatch) {
      const zid = decodeURIComponent(zoneMatch[1]);
      const zone = state.zones.find((z) => z.id === zid);
      if (!zone) throw new DeckError('Zone not found', 404);
      if (method === 'GET') return this.envelope(zone);
      if (method === 'PATCH') {
        Object.assign(zone, body);
        return this.envelope(zone);
      }
      if (method === 'DELETE') {
        state.zones = state.zones.filter((z) => z.id !== zid);
        return this.envelope({ id: zid });
      }
    }

    const dnsListMatch = path.match(/^\/zones\/([^/]+)\/dns_records$/);
    if (dnsListMatch) {
      const zid = decodeURIComponent(dnsListMatch[1]);
      const list = state.dns[zid] ?? (state.dns[zid] = []);
      if (method === 'GET') {
        const filtered = list.filter((r) => !query?.type || r.type === query.type);
        const p = this.paginate(filtered, query);
        return this.envelope(p.rows, p.info);
      }
      if (method === 'POST') {
        const rec = { id: 'r' + this.nextId++, modified_on: '2026-01-02T00:00:00Z', ...body };
        list.push(rec);
        return this.envelope(rec);
      }
    }

    const dnsItemMatch = path.match(/^\/zones\/([^/]+)\/dns_records\/([^/]+)$/);
    if (dnsItemMatch) {
      const zid = decodeURIComponent(dnsItemMatch[1]);
      const rid = decodeURIComponent(dnsItemMatch[2]);
      const list = state.dns[zid] ?? [];
      const rec = list.find((r) => r.id === rid);
      if (!rec) throw new DeckError('Record not found', 404);
      if (method === 'GET') return this.envelope(rec);
      if (method === 'PUT' || method === 'PATCH') {
        Object.assign(rec, body, { modified_on: '2026-02-02T00:00:00Z' });
        return this.envelope(rec);
      }
      if (method === 'DELETE') {
        state.dns[zid] = list.filter((r) => r.id !== rid);
        return this.envelope({ id: rid });
      }
    }

    const schedMatch = path.match(/^\/accounts\/[^/]+\/workers\/scripts\/([^/]+)\/schedules$/);
    if (schedMatch) {
      const name = decodeURIComponent(schedMatch[1]);
      if (method === 'GET') return this.envelope({ schedules: state.schedules[name] ?? [] });
      if (method === 'PUT') {
        state.schedules[name] = (body as Row[]).map((b) => ({ cron: b.cron }));
        return this.envelope({ schedules: state.schedules[name] });
      }
    }

    const depMatch = path.match(/^\/accounts\/[^/]+\/workers\/scripts\/([^/]+)\/deployments$/);
    if (depMatch) {
      const name = decodeURIComponent(depMatch[1]);
      const list = state.deployments[name] ?? (state.deployments[name] = []);
      if (method === 'GET') return this.envelope({ deployments: list });
      if (method === 'POST') {
        const dep = { id: 'dep' + this.nextId++, created_on: '2026-01-01', ...body };
        list.unshift(dep);
        return this.envelope(dep);
      }
    }

    const tunnelListPath = `${this.root}/cfd_tunnel`;
    if (path === tunnelListPath && method === 'GET') {
      const p = this.paginate(state.tunnels, query);
      return this.envelope(p.rows, p.info);
    }
    const tunnelItemMatch = path.match(/^\/accounts\/[^/]+\/cfd_tunnel\/([^/]+)$/);
    if (tunnelItemMatch) {
      const id = decodeURIComponent(tunnelItemMatch[1]);
      if (method === 'DELETE') {
        state.tunnels = state.tunnels.filter((t) => t.id !== id);
        return this.envelope({ id });
      }
      const found = state.tunnels.find((t) => t.id === id);
      if (!found) throw new DeckError('Tunnel not found', 404);
      return this.envelope(found);
    }

    const bucketsPath = `${this.root}/r2/buckets`;
    if (path === bucketsPath && method === 'GET') {
      return this.envelope({ buckets: state.buckets }, { per_page: 50, cursor: '' });
    }

    if (path.endsWith('/email/routing') && method === 'GET') {
      return this.envelope({ status: 'ready' });
    }
    if (path.endsWith('/email/routing/rules') || path.endsWith('/email/routing/rules/catch_all')) {
      const zid = path.split('/')[2];
      const rules = state.emailRules[zid] ?? (state.emailRules[zid] = []);
      if (method === 'GET') {
        if (path.endsWith('/catch_all')) {
          return this.envelope(rules.find((r) => r.matchers?.[0]?.type === 'all') ?? { matchers: [{ type: 'all' }], actions: [{ type: 'drop' }] });
        }
        return this.envelope(rules);
      }
      if (method === 'POST' || method === 'PUT') {
        const rule = { id: 'rule' + this.nextId++, ...body };
        rules.push(rule);
        return this.envelope(rule);
      }
    }
    const ruleItemMatch = path.match(/^\/zones\/([^/]+)\/email\/routing\/rules\/([^/]+)$/);
    if (ruleItemMatch) {
      const rules = state.emailRules[decodeURIComponent(ruleItemMatch[1])] ?? [];
      const found = rules.find((r) => r.id === decodeURIComponent(ruleItemMatch[2]));
      if (found) return this.envelope(found);
    }

    const tokensMatch = path.match(/^(?:\/accounts\/[^/]+|\/user)\/tokens(?:\/([^/]+))?$/);
    if (tokensMatch) {
      if (path.endsWith('/permission_groups')) return this.envelope(pgGroups);
      const id = tokensMatch[1] ? decodeURIComponent(tokensMatch[1]) : null;
      if (method === 'GET' && !id) {
        const p = this.paginate(state.tokens, query);
        return this.envelope(p.rows, p.info);
      }
      if (method === 'GET' && id) {
        const found = state.tokens.find((t) => t.id === id);
        if (!found) throw new DeckError('Token not found', 404);
        return this.envelope(found);
      }
      if (method === 'POST' && !id) {
        const token = { id: 'tok' + this.nextId++, ...body, value: 'secret-token-value' };
        state.tokens.push(token);
        return this.envelope(token);
      }
      if (method === 'PUT' && id) {
        const idx = state.tokens.findIndex((t) => t.id === id);
        if (idx >= 0) state.tokens[idx] = { ...state.tokens[idx], ...body };
        return this.envelope(state.tokens[idx] ?? { id, ...body });
      }
      if (method === 'DELETE' && id) {
        state.tokens = state.tokens.filter((t) => t.id !== id);
        return this.envelope({ id });
      }
    }

    throw new Error(`Unhandled fake request: ${method} ${path}`);
  }

  async request(method: string, path: string, options?: ApiRequestOptions): Promise<Uint8Array> {
    this.calls.push({ method, path, body: options?.body, query: options?.query, rawBody: options?.rawBody });
    const isWrite = method !== 'GET' && !(method === 'POST' && path === '/graphql');
    if (isWrite && !this.allowWrites) throw DeckError.denied();
    const payload = this.route(method, path, options);
    return new TextEncoder().encode(JSON.stringify(payload));
  }

  async json<T = any>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
    const bytes = await this.request(method, path, { body, query });
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'result' in parsed) return parsed.result as T;
    return parsed as T;
  }
}

function makeState(): FakeState {
  return {
    zones: [
      { id: ZONE_ID, name: 'example.com', status: 'active', account: { id: ACCOUNT } },
      { id: ZONE2_ID, name: 'other.org', status: 'active', account: { id: ACCOUNT } },
    ],
    dns: {
      [ZONE_ID]: [
        { id: 'r1', type: 'A', name: 'www.example.com', content: '1.2.3.4', ttl: 300, proxied: true, modified_on: '2026-01-01T00:00:00Z' },
      ],
      [ZONE2_ID]: [],
    },
    buckets: [{ id: 'bucket-1', name: 'media' }],
    tunnels: [{ id: 'tun-1', name: 'office-tunnel', status: 'healthy' }],
    schedules: { myworker: [{ cron: '0 0 * * *' }] },
    deployments: {
      myworker: [{ id: 'd0', strategy: 'percentage', versions: [{ version_id: V1, percentage: 100 }] }],
    },
    emailRules: { [ZONE_ID]: [] },
    tokens: [{ id: 'tok-existing', name: 'ci-token', modified_on: '2026-01-01T00:00:00Z', policies: [] }],
  };
}

function makeCtx(api: FakeApi, s3Overrides: Partial<Record<string, any>> = {}) {
  const s3Calls: any[][] = [];
  const fakeS3 = {
    list: async (...args: any[]) => {
      s3Calls.push(['list', ...args]);
      return { objects: [{ key: 'a.txt', size: 3, lastModified: '2026', etag: 'e' }], prefixes: [] };
    },
    putFile: async () => 'etag-1',
    getBytes: async () => new TextEncoder().encode('hello'),
    remove: async () => undefined,
    presign: (bucket: string, key: string, method: string, expires: number) =>
      `https://r2.example.com/${bucket}/${key}?method=${method}&expires=${expires}&sig=xyz`,
    ...s3Overrides,
  };
  const ctx: ServiceContext = {
    accounts: () => [],
    appProxy: () => '',
    selectedAccountId: () => 'acct-1',
    getApi: () => api,
    getS3: () => fakeS3 as any,
    fetchDoH: async (name, type) => ({ name, type, Answer: [] }),
    saveBinary: async (name) => ({ saved: true, filePath: '/tmp/' + name }),
    saveText: async () => ({ saved: true }),
    verifyApi: async () => ({ tokenId: 't', status: 'active' }),
  };
  return { ctx, s3Calls };
}

const validDraft = {
  type: 'A', name: 'api', content: '5.6.7.8', ttl: 300, proxied: false,
  priority: 10, comment: '', tags: '', dataText: '',
};

describe('FlareDeck product service handlers', () => {
  let api: FakeApi;
  let state: FakeState;

  beforeEach(() => {
    state = makeState();
    api = new FakeApi(state);
  });

  it('1. zone:create sets account.id and rejects read-only clients', async () => {
    const { ctx } = makeCtx(api);
    const created = await handleServiceAction('zone:create', { name: 'NewSite.com' }, ctx) as Row;
    expect(created.name).toBe('newsite.com');
    const post = api.calls.find((c) => c.method === 'POST' && c.path === '/zones');
    expect(post?.body).toEqual({ name: 'newsite.com', account: { id: ACCOUNT }, jump_start: true });

    api.allowWrites = false;
    await expect(handleServiceAction('zone:create', { name: 'readonly.example.org' }, ctx))
      .rejects.toBeInstanceOf(DeckError);
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('2. dns:save validates TTL/name, creates & updates, and detects stale original', async () => {
    const { ctx } = makeCtx(api);
    await expect(handleServiceAction('dns:save', {
      zoneId: ZONE_ID, zoneName: 'example.com', draft: { ...validDraft, ttl: 15 },
    }, ctx)).rejects.toThrow(/TTL/);

    await expect(handleServiceAction('dns:save', {
      zoneId: ZONE_ID, zoneName: 'example.com', draft: { ...validDraft, name: 'evil.other.com' },
    }, ctx)).rejects.toThrow();

    const created = await handleServiceAction('dns:save', {
      zoneId: ZONE_ID, zoneName: 'example.com',
      draft: { ...validDraft, name: 'www', content: '9.9.9.9', proxied: true },
    }, ctx) as Row;
    expect(created.name).toBe('www.example.com');
    expect(created.ttl).toBe(1); // proxied A forces automatic TTL 1

    const original = state.dns[ZONE_ID].find((r) => r.id === 'r1')!;
    const updated = await handleServiceAction('dns:save', {
      zoneId: ZONE_ID, zoneName: 'example.com', recordId: 'r1', original,
      draft: { ...validDraft, name: 'www.example.com', content: '8.8.8.8', ttl: 600 },
    }, ctx) as Row;
    expect(updated.content).toBe('8.8.8.8');
    expect(api.calls.some((c) => c.method === 'PUT' && c.path.endsWith('/dns_records/r1'))).toBe(true);

    const putCount = api.calls.filter((c) => c.method === 'PUT').length;
    await expect(handleServiceAction('dns:save', {
      zoneId: ZONE_ID, zoneName: 'example.com', recordId: 'r1',
      original: { ...original, modified_on: '2020-01-01T00:00:00Z' },
      draft: { ...validDraft, name: 'www.example.com' },
    }, ctx)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(putCount);
  });

  it('3. resource:list decodes pages and resource:delete enforces typed confirmation', async () => {
    const { ctx } = makeCtx(api);
    const page = await handleServiceAction('resource:list', { kind: 'tunnels' }, ctx) as Row;
    expect(page.rows).toHaveLength(1);
    expect(page.more).toBe(false);

    await expect(handleServiceAction('resource:delete', {
      kind: 'tunnels', row: state.tunnels[0], confirmation: 'wrong-name',
    }, ctx)).rejects.toBeInstanceOf(DeckError);
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);

    const ok = await handleServiceAction('resource:delete', {
      kind: 'tunnels', row: state.tunnels[0], confirmation: 'office-tunnel',
    }, ctx);
    expect(ok).toBe(true);
    expect(state.tunnels).toHaveLength(0);
    expect(api.calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/cfd_tunnel/tun-1'))).toBe(true);
  });

  it('4. worker:setSchedules validates cron before PUT and verifies readback', async () => {
    const { ctx } = makeCtx(api);
    await expect(handleServiceAction('worker:setSchedules', { name: 'myworker', crons: ['*/5 * * * *', '*/5 * * * *'] }, ctx))
      .rejects.toBeInstanceOf(DeckError);
    await expect(handleServiceAction('worker:setSchedules', { name: 'myworker', crons: ['not a cron'] }, ctx))
      .rejects.toBeInstanceOf(DeckError);
    expect(api.calls.some((c) => c.method === 'PUT')).toBe(false);

    const result = await handleServiceAction('worker:setSchedules', {
      name: 'myworker', crons: ['*/5 * * * *', '0 12 * * MON-FRI'],
    }, ctx);
    expect(result).toBe(true);
    expect(state.schedules.myworker.map((r) => r.cron)).toEqual(['*/5 * * * *', '0 12 * * MON-FRI']);
  });

  it('5. worker:traffic rejects bad input and sends percentage strategy summing to 100', async () => {
    const { ctx } = makeCtx(api);
    await expect(handleServiceAction('worker:traffic', {
      name: 'myworker', first: V1, second: V2, percentage: 100,
    }, ctx)).rejects.toBeInstanceOf(DeckError);
    await expect(handleServiceAction('worker:traffic', {
      name: 'myworker', first: V1, second: V1, percentage: 50,
    }, ctx)).rejects.toBeInstanceOf(DeckError);
    expect(api.calls.some((c) => c.method === 'POST' && c.path.includes('/deployments'))).toBe(false);

    const ok = await handleServiceAction('worker:traffic', {
      name: 'myworker', first: V1, second: V2, percentage: 30,
    }, ctx);
    expect(ok).toBe(true);
    const post = api.calls.find((c) => c.method === 'POST' && c.path.endsWith('/workers/scripts/myworker/deployments'));
    expect(post?.body.strategy).toBe('percentage');
    const sum = post?.body.versions.reduce((s: number, v: Row) => s + v.percentage, 0);
    expect(sum).toBe(100);
  });

  it('6. email:saveRule validates alias domain and builds literal matcher + forward action', async () => {
    const { ctx } = makeCtx(api);
    await expect(handleServiceAction('email:saveRule', {
      zoneId: ZONE_ID, zoneName: 'example.com', catchAll: false,
      draft: { name: 'sales', alias: 'sales@wrong.com', action: 'forward', destination: 'me@gmail.com', worker: '', enabled: true },
    }, ctx)).rejects.toThrow(/example\.com/);

    const saved = await handleServiceAction('email:saveRule', {
      zoneId: ZONE_ID, zoneName: 'example.com', catchAll: false,
      draft: { name: 'sales', alias: 'sales@example.com', action: 'forward', destination: 'me@gmail.com', worker: '', enabled: true },
    }, ctx) as Row;
    const post = api.calls.find((c) => c.method === 'POST' && c.path === `/zones/${ZONE_ID}/email/routing/rules`);
    expect(post?.body.matchers).toEqual([{ type: 'literal', field: 'to', value: 'sales@example.com' }]);
    expect(post?.body.actions).toEqual([{ type: 'forward', value: ['me@gmail.com'] }]);
    expect(saved.id).toBeTruthy();
  });

  it('7. token:save rejects no-allow policies and builds selected-scope resources', async () => {
    const { ctx } = makeCtx(api);
    const baseDraft = {
      name: 'dns-editor', includeIPs: '', excludeIPs: '',
      policies: [{ id: 'p1', scope: 'com.cloudflare.api.account.zone' as const, target: 'selected' as const, resources: [ZONE_ID], permissions: ['pg-zone'], deny: false }],
    };
    await expect(handleServiceAction('token:save', {
      owner: 'account', draft: { ...baseDraft, policies: [{ ...baseDraft.policies[0], deny: true }] },
    }, ctx)).rejects.toBeInstanceOf(DeckError);
    expect(api.calls.some((c) => c.method === 'POST' && c.path.endsWith('/tokens'))).toBe(false);

    const res = await handleServiceAction('token:save', { owner: 'account', draft: baseDraft }, ctx) as Row;
    expect(res.secret).toBe('secret-token-value');
    const post = api.calls.find((c) => c.method === 'POST' && c.path.endsWith('/tokens'));
    expect(post?.body.policies[0].resources).toEqual({ [`com.cloudflare.api.account.zone.${ZONE_ID}`]: '*' });
    expect(post?.body.policies[0].permission_groups).toEqual([{ id: 'pg-zone' }]);
  });

  it('8. s3:presign returns a URL and s3:list delegates to the S3 client', async () => {
    const { ctx, s3Calls } = makeCtx(api);
    const presigned = await handleServiceAction('s3:presign', {
      bucket: 'media', key: 'folder/a.jpg', method: 'GET', expires: 600,
    }, ctx) as { url: string };
    expect(typeof presigned.url).toBe('string');
    expect(presigned.url).toContain('https://r2.example.com/media/folder/a.jpg');
    expect(presigned.url).toContain('expires=600');

    const listed = await handleServiceAction('s3:list', {
      bucket: 'media', prefix: 'folder/', continuation: 'next-token',
    }, ctx) as Row;
    expect(s3Calls).toEqual([['list', 'media', 'folder/', 'next-token']]);
    expect(listed.objects).toHaveLength(1);
  });

  it('extra: path safety rejects dot-segments and secrets rename conflict rejects update', async () => {
    const { ctx } = makeCtx(api);
    await expect(handleServiceAction('tunnel:token', { id: '..' }, ctx)).rejects.toBeInstanceOf(DeckError);
    await expect(handleServiceAction('tunnel:token', { id: '/abs' }, ctx)).rejects.toBeInstanceOf(DeckError);
    expect(api.calls).toHaveLength(0);

    await expect(handleServiceAction('resource:save', {
      kind: 'secrets', parent: `${api.root}/workers/scripts/myworker`,
      row: { name: 'API_KEY' }, payload: { name: 'OTHER_KEY', text: 'x' },
    }, ctx)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('extra: overview:get tolerates partial 403 failures and pushes warnings', async () => {
    const { ctx } = makeCtx(api);
    const originalRequest = api.request.bind(api);
    api.request = async (method, path, options) => {
      if (path.includes('/cfd_tunnel')) throw new DeckError('Forbidden', 403);
      return originalRequest(method, path, options);
    };
    const data = await handleServiceAction('overview:get', {}, ctx) as Row;
    expect(data.zones).toHaveLength(2);
    expect(data.tunnels).toEqual([]);
    expect(data.warnings.length).toBeGreaterThanOrEqual(2); // tunnels + registrar (unhandled fake -> error) or graphql
  });
});
