import { DeckError } from '../../shared/client';
import { buildDnsPayload, parseBind, serializeBind } from '../../shared/dns';
import type { DNSDraft, DNSRecord, OverviewData, OverviewTrafficPoint, Row, Zone } from '../../shared/types';
import { assertWrites, asRow, errorMessage, getEnvelope, isObj, pageFromEnvelope, requireNonEmpty, seg, toRows } from './helpers';
import type { ServiceContext } from './types';

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const SSL_MODES = new Set(['off', 'flexible', 'full', 'strict']);

function cleanDomain(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/, '') : '';
  if (!DOMAIN_RE.test(name)) throw new DeckError('请输入有效的域名 / Enter a valid domain name');
  return name;
}

function dnsApi(ctx: ServiceContext) {
  return ctx.getApi('domains');
}

export const zoneHandlers = {
  async list(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    const page = Math.max(1, Math.floor(Number(input.page) || 1));
    const perPage = Math.min(50, Math.max(1, Math.floor(Number(input.perPage) || 50)));
    const env = await getEnvelope(api, '/zones', {
      'account.id': api.accountID,
      name: typeof input.query === 'string' && input.query.trim() ? input.query.trim() : undefined,
      page: String(page),
      per_page: String(perPage),
    });
    let rows = toRows(env?.result);
    if (input.status) rows = rows.filter((z) => z.status === input.status);
    return pageFromEnvelope<Zone>(env, page, perPage, rows as unknown as Zone[]);
  },

  async create(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    const name = cleanDomain(input.name);
    const row = await api.json('POST', '/zones', { name, account: { id: api.accountID }, jump_start: true });
    if (!isObj(row)) throw DeckError.unexpected();
    return row as Zone;
  },

  async update(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    const base = '/zones/' + seg(input.zoneId);
    const current = await api.json('GET', base);
    if (isObj(current?.account) && current.account.id && current.account.id !== api.accountID) throw DeckError.conflict();
    if (typeof input.paused !== 'boolean') throw new DeckError('缺少 paused 参数 / Missing paused flag');
    const row = await api.json('PATCH', base, { paused: input.paused });
    if (!isObj(row)) throw DeckError.unexpected();
    return row as Zone;
  },

  async delete(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    const base = '/zones/' + seg(input.zoneId);
    const current = await api.json('GET', base);
    if (!isObj(current) || !input.confirmation || input.confirmation !== current.name) {
      throw new DeckError('确认名称与站点域名不一致 / Confirmation does not match the zone name');
    }
    if (isObj(current.account) && current.account.id && current.account.id !== api.accountID) throw DeckError.conflict();
    await api.request('DELETE', base);
    return true;
  },

  async ssl(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    const base = '/zones/' + seg(input.zoneId);
    const [sslRes, uniRes] = await Promise.allSettled([
      api.json('GET', base + '/settings/ssl'),
      api.json('GET', base + '/ssl/universal/settings'),
    ]);
    return {
      ssl: sslRes.status === 'fulfilled' ? asRow(sslRes.value) : {},
      universal: uniRes.status === 'fulfilled' ? asRow(uniRes.value) : {},
    };
  },

  async setSsl(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    if (typeof input.value !== 'string' || !SSL_MODES.has(input.value)) {
      throw new DeckError('无效的 SSL 模式 / Invalid SSL mode');
    }
    const row = await api.json('PATCH', '/zones/' + seg(input.zoneId) + '/settings/ssl', { value: input.value });
    return asRow(row);
  },
};

async function listAllZonesForSearch(api: ReturnType<typeof dnsApi>): Promise<Zone[]> {
  const zones: Zone[] = [];
  for (let page = 1; page <= 5 && zones.length < 50; page++) {
    try {
      const env = await getEnvelope(api, '/zones', { 'account.id': api.accountID, page: String(page), per_page: '50' });
      const batch = toRows(env?.result) as unknown as Zone[];
      zones.push(...batch);
      const totalPages = Number(env?.result_info?.total_pages) || 1;
      if (page >= totalPages || batch.length < 50) break;
    } catch {
      break;
    }
  }
  return zones.slice(0, 50);
}

export const dnsHandlers = {
  async list(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    const page = Math.max(1, Math.floor(Number(input.page) || 1));
    const perPage = Math.min(500, Math.max(1, Math.floor(Number(input.perPage) || 100)));
    const query: Record<string, string | undefined> = {
      page: String(page),
      per_page: String(perPage),
      type: input.type || undefined,
      name: input.name || undefined,
      content: input.content || undefined,
      proxied: typeof input.proxied === 'boolean' ? String(input.proxied) : undefined,
    };
    const env = await getEnvelope(api, '/zones/' + seg(input.zoneId) + '/dns_records', query);
    return pageFromEnvelope<DNSRecord>(env, page, perPage);
  },

  async search(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    const q = String(input.query ?? '').trim().toLowerCase();
    if (!q) return [];
    const zones = await listAllZonesForSearch(api);
    const hits: { zone: Zone; record: DNSRecord }[] = [];
    for (let i = 0; i < zones.length && hits.length < 200; i += 5) {
      const batch = zones.slice(i, i + 5);
      const results = await Promise.all(batch.map(async (zone) => {
        const found: DNSRecord[] = [];
        try {
          const base = '/zones/' + seg(zone.id) + '/dns_records';
          for (let page = 1; page <= 2; page++) {
            const env = await getEnvelope(api, base, { page: String(page), per_page: '100' });
            const rows = toRows(env?.result) as unknown as DNSRecord[];
            for (const r of rows) {
              const hay = `${r.name ?? ''}\n${r.content ?? ''}`.toLowerCase();
              if (hay.includes(q)) found.push(r);
            }
            const totalPages = Number(env?.result_info?.total_pages) || 1;
            if (page >= totalPages || rows.length < 100) break;
          }
        } catch {
          // Zones without DNS read permission are skipped.
        }
        return { zone, records: found };
      }));
      for (const r of results) {
        for (const record of r.records) {
          if (hits.length >= 200) break;
          hits.push({ zone: r.zone, record });
        }
      }
    }
    return hits.slice(0, 200);
  },

  async save(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    let payload: Record<string, unknown>;
    try {
      payload = buildDnsPayload(input.draft as DNSDraft, String(input.zoneName ?? ''));
    } catch (err) {
      throw err instanceof DeckError ? err : new DeckError(errorMessage(err));
    }
    const base = '/zones/' + seg(input.zoneId) + '/dns_records';
    if (input.recordId) {
      const path = base + '/' + seg(input.recordId);
      const current = await api.json('GET', path);
      const original = input.original as DNSRecord | undefined;
      if (original) {
        if ((original.modified_on && current?.modified_on !== original.modified_on) ||
          (original.content !== undefined && current?.content !== original.content)) {
          throw DeckError.conflict();
        }
      }
      const saved = await api.json('PUT', path, payload);
      return asRow(saved);
    }
    const saved = await api.json('POST', base, payload);
    return asRow(saved);
  },

  async delete(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    if (!input.name || input.confirmation !== input.name) {
      throw new DeckError('确认名称与记录名称不一致 / Confirmation does not match the record name');
    }
    const path = '/zones/' + seg(input.zoneId) + '/dns_records/' + seg(input.recordId);
    await api.request('DELETE', path);
    return true;
  },

  async bulkProxy(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    const ids: string[] = Array.isArray(input.recordIds) ? input.recordIds.filter(Boolean) : [];
    const proxied = Boolean(input.proxied);
    let updated = 0;
    const failed: string[] = [];
    const base = '/zones/' + seg(input.zoneId) + '/dns_records/';
    for (let i = 0; i < ids.length; i += 8) {
      const chunk = ids.slice(i, i + 8);
      const results = await Promise.allSettled(chunk.map(async (id) => {
        const path = base + seg(id);
        const current = await api.json('GET', path);
        const ttl = proxied ? 1 : Number(current?.ttl) || 300;
        await api.json('PATCH', path, { proxied, ttl });
      }));
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled') updated++;
        else failed.push(`${chunk[idx]}: ${errorMessage(r.reason)}`);
      });
    }
    return { updated, failed };
  },

  async importBind(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    assertWrites(api);
    const parsed = parseBind(String(input.zoneName ?? ''), String(input.bind ?? ''));
    const base = '/zones/' + seg(input.zoneId) + '/dns_records';
    let created = 0;
    const failed: string[] = parsed.skipped.map((s) => 'Skipped / 已跳过: ' + s);
    for (const draft of parsed.drafts) {
      try {
        const payload = buildDnsPayload(draft, input.zoneName);
        await api.json('POST', base, payload);
        created++;
      } catch (err) {
        failed.push(`${draft.name}: ${errorMessage(err)}`);
      }
    }
    return { created, failed };
  },

  async exportBind(ctx: ServiceContext, input: any) {
    const api = dnsApi(ctx);
    const base = '/zones/' + seg(input.zoneId) + '/dns_records';
    const rows: DNSRecord[] = [];
    for (let page = 1; page <= 20; page++) {
      const env = await getEnvelope(api, base, { page: String(page), per_page: '500' });
      const batch = toRows(env?.result) as unknown as DNSRecord[];
      rows.push(...batch);
      const totalPages = Number(env?.result_info?.total_pages) || null;
      if (totalPages !== null ? page >= totalPages : batch.length < 500) break;
    }
    return { bind: serializeBind(input.zoneName, rows) };
  },

  async publicCheck(ctx: ServiceContext, input: any) {
    const name = requireNonEmpty(input.name, '请输入要查询的域名 / Enter a domain to look up');
    const type = requireNonEmpty(input.type, '请选择记录类型 / Choose a record type');
    return ctx.fetchDoH(name, type);
  },
};

const GRAPHQL_QUERY =
  'query($zones:[String!]!, $from:Time!, $to:Time!){ viewer { zones(filter:{zoneTag_in:$zones}) { zoneTag httpRequests1dGroups(limit:7, orderBy:{date_ASC}, filter:{date_geq:$from, date_leq:$to}) { dimensions { date } sum { requests bytes cachedRequests cachedBytes } } } } }';

export async function getOverview(ctx: ServiceContext, input: any): Promise<OverviewData> {
  const api = ctx.getApi(undefined, input.accountId);
  const warnings: string[] = [];
  const today = new Date();
  const from = new Date(today.getTime() - 7 * 86400_000).toISOString().slice(0, 10);
  const to = today.toISOString().slice(0, 10);

  const zonesTask = (async () => {
    const env = await getEnvelope(api, '/zones', { 'account.id': api.accountID, page: '1', per_page: '50' });
    const zones = toRows(env?.result) as unknown as Zone[];
    const top = zones.slice(0, 6);
    const byZone = new Map<string, OverviewTrafficPoint[]>();
    if (top.length) {
      try {
        const res = await api.json<any>('POST', '/graphql', {
          query: GRAPHQL_QUERY,
          variables: { zones: top.map((z) => z.id), from, to },
        });
        const viewerZones = res?.data?.viewer?.zones ?? res?.viewer?.zones;
        if (!Array.isArray(viewerZones)) throw new Error(res?.errors?.[0]?.message || 'GraphQL traffic unavailable');
        for (const item of viewerZones) {
          const points: OverviewTrafficPoint[] = [];
          for (const g of Array.isArray(item.httpRequests1dGroups) ? item.httpRequests1dGroups : []) {
            points.push({
              date: String(g.dimensions?.date ?? ''),
              requests: Number(g.sum?.requests ?? 0),
              bytes: Number(g.sum?.bytes ?? 0),
              cachedRequests: Number(g.sum?.cachedRequests ?? 0),
              cachedBytes: Number(g.sum?.cachedBytes ?? 0),
            });
          }
          if (item.zoneTag) byZone.set(String(item.zoneTag), points);
        }
      } catch (err) {
        warnings.push(`站点流量 / Zone traffic: ${errorMessage(err)}`);
      }
    }
    return zones.map((zone) => ({ zone, series: byZone.get(zone.id) ?? [] }));
  })();

  const registrarTask = (async () => {
    const env = await getEnvelope(api, api.root + '/registrar/registrations', { per_page: '50' });
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const all = toRows(env?.result).map((r) => {
      const expiresAt = String(r.registry_expires_at || r.expires_at || r.expires_on || '');
      const ts = Date.parse(expiresAt);
      const daysLeft = Number.isFinite(ts) ? Math.ceil((ts - startOfToday) / 86400_000) : NaN;
      return {
        name: String(r.domain_name || r.name || r.domain || ''),
        expiresAt,
        daysLeft,
        autoRenew: r.auto_renew === undefined ? undefined : Boolean(r.auto_renew),
      };
    }).filter((d) => d.name && Number.isFinite(d.daysLeft));
    const soon = all.filter((d) => d.daysLeft <= 60);
    return (soon.length >= 5 ? soon : all).slice(0, 20);
  })();

  const tunnelsTask = (async () => {
    const env = await getEnvelope(api, api.root + '/cfd_tunnel', { is_deleted: 'false', per_page: '20' });
    return toRows(env?.result).map((r) => ({
      id: String(r.id ?? ''),
      name: String(r.name ?? ''),
      status: String(r.status ?? ''),
      connections: Array.isArray(r.connections) ? r.connections.length : 0,
    }));
  })();

  const pagesTask = (async () => {
    const env = await getEnvelope(api, api.root + '/pages/projects', { page: '1', per_page: '10' });
    return toRows(env?.result).slice(0, 5).map((p) => {
      const latest = asRow(p.latest_deployment);
      return {
        project: String(p.name ?? ''),
        url: String(latest.url || p.subdomain || ''),
        status: String(latest.latest_stage?.status || ''),
        environment: String(latest.environment || ''),
        createdOn: String(latest.created_on || ''),
      };
    });
  })();

  const [zonesRes, registrarRes, tunnelsRes, pagesRes] = await Promise.allSettled([
    zonesTask, registrarTask, tunnelsTask, pagesTask,
  ]);
  const collect = <T,>(res: PromiseSettledResult<T>, fallback: T, label: string): T => {
    if (res.status === 'fulfilled') return res.value;
    warnings.push(`${label}: ${errorMessage(res.reason)}`);
    return fallback;
  };

  return {
    zones: collect(zonesRes, [], '站点与流量 / Zones & traffic'),
    expiringDomains: collect(registrarRes, [], '域名到期 / Registrar'),
    tunnels: collect(tunnelsRes, [], '隧道 / Tunnels'),
    pagesDeployments: collect(pagesRes, [], 'Pages 部署 / Pages deployments'),
    warnings,
  };
}
