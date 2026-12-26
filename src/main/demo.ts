import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { DeckError, type ApiClient, type ApiRequestOptions } from '../shared/client';
import { R2S3Client } from './s3';
import type { Row } from '../shared/types';

const ACC_HEX = '0123456789abcdef0123456789abcdef';
const hex32 = (seed: string) => {
  let h = '';
  for (let i = 0; i < seed.length; i++) h += (seed.charCodeAt(i) % 16).toString(16);
  return (h + 'abcdef0123456789abcdef0123456789abcdef').slice(0, 32);
};

const nowIso = () => new Date().toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
const daysAhead = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10) + 'T00:00:00Z';

interface DemoState {
  zones: Row[];
  dns: Record<string, Row[]>;
  code: Record<string, string>;
  collections: Record<string, Row[]>;
}

function seedCollections(s: DemoState, path: string): Row[] {
  if (s.collections[path]) return s.collections[path];
  let rows: Row[] = [];
  if (path.endsWith('/r2/buckets')) {
    rows = [
      { name: 'flaredeck-assets', creation_date: daysAgo(90), location: 'APAC', storage_class: 'Standard' },
      { name: 'flaredeck-backups', creation_date: daysAgo(200), location: 'WNAM', storage_class: 'Standard' },
    ];
  } else if (path.endsWith('/domains/custom')) {
    rows = [{ domain: 'static.example.com', status: { ownership: 'active', ssl: 'active' }, enabled: true, minTLS: '1.2' }];
  } else if (path.endsWith('/workers/scripts')) {
    rows = ['hello-worker', 'api-gateway', 'cron-cleanup'].map((name, i) => ({ id: name, name, created_on: daysAgo(60 + i), modified_on: daysAgo(i + 1) }));
  } else if (path.endsWith('/workers/workers')) {
    rows = ['hello-worker', 'api-gateway', 'cron-cleanup'].map((name, i) => ({ id: name, name, tags: ['demo'], modified_on: daysAgo(i + 1), created_on: daysAgo(60) }));
  } else if (path.endsWith('/workers/domains')) {
    rows = [{ id: 'wd-1', hostname: 'api.example.com', service: 'api-gateway', environment: 'production', zone_id: s.zones[0].id }];
  } else if (path.includes('/pages/projects') && path.endsWith('/domains')) {
    rows = [{ name: 'docs.example.com', status: 'active', validation_data: { status: 'active' }, verification_data: { status: 'active' } }];
  } else if (path.includes('/pages/projects') && path.endsWith('/deployments')) {
    rows = [0, 1, 2].map((i) => ({
      id: `dep_${i + 1}${hex32('dep' + i).slice(0, 24)}`, short_id: `d${i}f4a9${i}`, url: `https://demo${i}.flaredeck-demo.pages.dev`,
      environment: i === 0 ? 'production' : 'preview', created_on: daysAgo(i * 2 + 1),
      latest_stage: { name: 'deploy', status: i === 2 ? 'failure' : 'success' },
      deployment_trigger: { metadata: { branch: i === 0 ? 'main' : 'feature/preview', commit_message: 'Update landing page copy' } },
      stages: [{ name: 'clone', status: 'success' }, { name: 'build', status: 'success' }, { name: 'deploy', status: i === 2 ? 'failure' : 'success' }],
    }));
  } else if (path.endsWith('/pages/projects')) {
    rows = [
      { name: 'flaredeck-docs', subdomain: 'flaredeck-docs.pages.dev', production_branch: 'main', created_on: daysAgo(120), source: { type: 'github', config: { repo_name: 'smile9493/FlareDeck' } },
        build_config: { build_command: 'npm run build', destination_dir: 'dist', root_dir: '', build_caching: true },
        deployment_configs: { production: { compatibility_date: '2025-06-01', compatibility_flags: [], env_vars: { API_BASE: { type: 'plain_text', value: 'https://api.example.com' } } }, preview: {} },
        latest_deployment: { id: 'dep_1', url: 'https://flaredeck-docs.pages.dev', environment: 'production', created_on: daysAgo(1), latest_stage: { name: 'deploy', status: 'success' } } },
      { name: 'flaredeck-dashboard', subdomain: 'flaredeck-dashboard.pages.dev', production_branch: 'main', created_on: daysAgo(80), source: { type: 'github', config: { repo_name: 'smile9493/dashboard' } },
        build_config: { build_command: 'pnpm build', destination_dir: 'dist', root_dir: '', build_caching: true }, deployment_configs: { production: {}, preview: {} },
        latest_deployment: { id: 'dep_3', url: 'https://preview.flaredeck-dashboard.pages.dev', environment: 'preview', created_on: daysAgo(0.4), latest_stage: { name: 'build', status: 'failure' } } },
    ];
  } else if (path.endsWith('/cfd_tunnel')) {
    rows = [
      { id: '11111111-2222-4333-8444-555555555501', name: 'nas-homelab', status: 'healthy', created_at: daysAgo(45), connections: [{ id: 'c1' }, { id: 'c2' }] },
      { id: '11111111-2222-4333-8444-555555555502', name: 'office-vpn', status: 'healthy', created_at: daysAgo(120), connections: [{ id: 'c3' }] },
      { id: '11111111-2222-4333-8444-555555555503', name: 'legacy-gateway', status: 'down', created_at: daysAgo(300), connections: [] },
    ];
  } else if (path.endsWith('/teamnet/routes')) {
    rows = [{ id: 'route-1', network: '192.168.2.0/24', tunnel_id: '11111111-2222-4333-8444-555555555501', comment: 'NAS 内网网段', virtual_network_id: 'vn-1' }];
  } else if (path.endsWith('/teamnet/virtual_networks')) {
    rows = [{ id: 'vn-1', name: 'homelab-vnet', comment: '家庭实验室虚拟网络', is_default_network: true }];
  } else if (path.endsWith('/zerotrust/routes/hostname')) {
    rows = [{ id: 'ph-1', hostname: 'nas.internal.example.com', tunnel_id: '11111111-2222-4333-8444-555555555501', virtual_network_id: 'vn-1' }];
  } else if (path.endsWith('/access/apps')) {
    rows = [{ id: 'app-1', name: 'Internal Admin', domain: 'admin.example.com', type: 'self_hosted', session_duration: '24h', allowed_idps: ['cloudflare'] }];
  } else if (path.endsWith('/access/policies')) {
    rows = [{ id: 'pol-1', name: 'Allow Employees', decision: 'allow', precedence: 1, include: [{ email: { email: 'ops@example.com' } }], require: [] }];
  } else if (path.endsWith('/access/service_tokens')) {
    rows = [{ id: 'st-1', name: 'CI Bot Token', client_id: 'demo.client.access', expires_at: daysAhead(180), duration: '8760h' }];
  } else if (path.endsWith('/registrar/registrations')) {
    rows = [
      { domain_name: 'example.com', registry_expires_at: daysAhead(18), expires_at: daysAhead(18), auto_renew: true, status: 'active' },
      { domain_name: 'example.org', registry_expires_at: daysAhead(240), expires_at: daysAhead(240), auto_renew: false, status: 'active' },
    ];
  } else if (path.endsWith('/ai-gateway/gateways')) {
    rows = [{ id: 'default-gw', name: 'default-gw', cache_ttl: 300, collect_logs: true, rate_limiting_interval: 60, rate_limiting_limit: 100, created_at: daysAgo(20), modified_on: daysAgo(2) }];
  } else if (path.endsWith('/custom-domains')) {
    rows = [{ hostname: 'ai.example.com', cname_target: 'default-gw.ai-gateway.cloudflare.com', status: 'active' }];
  } else if (path.endsWith('/routes')) {
    rows = [{ id: 'gw-route-1', name: 'chat-router', strategy: 'fallback', model: '@cf/meta/llama-3.1-8b-instruct' }];
  } else if (path.endsWith('/model_aliases')) {
    rows = [{ alias: 'fast-llm', model: '@cf/meta/llama-3.1-8b-instruct' }];
  } else if (path.endsWith('/logs')) {
    rows = [{ id: 'log-1', model: '@cf/meta/llama-3.1-8b-instruct', provider: 'workers-ai', status_code: 200, created_at: daysAgo(0.1), rating: undefined }];
  } else if (path.endsWith('/ssl/certificate_packs')) {
    rows = [{ id: 'cert-pack-1', type: 'universal', status: 'active', hosts: ['example.com', '*.example.com'], validity_months: 3 }];
  } else if (path.endsWith('/certificates')) {
    rows = [{ id: 'origin-cert-1', hostnames: ['origin.example.com'], status: 'active', expires_on: daysAhead(365) }];
  } else if (path.endsWith('/workers/routes')) {
    rows = [{ id: 'wroute-1', pattern: 'api.example.com/*', script: 'api-gateway' }];
  } else if (path.endsWith('/versions')) {
    rows = [
      { id: '11111111-2222-4333-8444-5555555555aa', number: 3, created_on: daysAgo(1), metadata: { author_id: 'demo', source: 'wrangler' } },
      { id: '11111111-2222-4333-8444-5555555555bb', number: 2, created_on: daysAgo(8), metadata: { author_id: 'demo', source: 'wrangler' } },
    ];
  } else if (path.endsWith('/secrets')) {
    rows = [{ name: 'API_SECRET', type: 'secret_text' }, { name: 'ENV_NAME', type: 'plain_text', text: 'production' }];
  } else if (path.endsWith('/rules/lists') || path.endsWith('/lists')) {
    rows = [{ id: 'list-1', name: 'redirects', kind: 'redirect', num_items: 3 }];
  }
  s.collections[path] = rows;
  return rows;
}

const PERMISSION_GROUPS = [
  'Zone:Read', 'Zone:Edit', 'DNS:Read', 'DNS:Edit', 'Zone Settings:Read', 'Zone Settings:Edit',
  'Workers Scripts:Read', 'Workers Scripts:Edit', 'Workers Routes:Edit', 'Pages:Read', 'Pages:Edit',
  'R2 Storage:Read', 'R2 Storage:Edit', 'Cloudflare Tunnel:Edit', 'Access: Apps and Policies:Edit',
  'Email Routing Rules:Edit', 'AI Gateway:Edit', 'Workers AI:Read',
].map((name, i) => ({
  id: hex32('pg' + i), name, category: name.split(':')[0],
  scopes: i < 2 ? ['com.cloudflare.api.account.zone', 'com.cloudflare.api.account']
    : ['com.cloudflare.api.account', 'com.cloudflare.api.account.zone'],
  is_selectable: true,
}));

class DemoStore {
  state: DemoState;
  constructor() {
    const zones = [
      { id: hex32('zone-example-com'), name: 'example.com', status: 'active', paused: false, plan: { name: 'Pro' }, created_on: daysAgo(500), name_servers: ['ada.ns.cloudflare.com', 'nick.ns.cloudflare.com'] },
      { id: hex32('zone-example-org'), name: 'example.org', status: 'active', paused: false, plan: { name: 'Free' }, created_on: daysAgo(180), name_servers: ['ada.ns.cloudflare.com', 'nick.ns.cloudflare.com'] },
    ];
    const mkDns = (z: Row, offset: number): Row[] => {
      const base = [
        { type: 'A', name: z.name, content: '203.0.113.10', proxied: true, ttl: 1 },
        { type: 'A', name: 'blog.' + z.name, content: '198.51.100.24', proxied: true, ttl: 1 },
        { type: 'CNAME', name: 'www.' + z.name, content: z.name, proxied: true, ttl: 1 },
        { type: 'AAAA', name: 'ipv6.' + z.name, content: '2001:db8::1', proxied: false, ttl: 300 },
        { type: 'MX', name: z.name, content: 'mail.' + z.name, priority: 10, proxied: false, ttl: 3600 },
        { type: 'TXT', name: z.name, content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"', proxied: false, ttl: 300 },
        { type: 'CAA', name: z.name, content: '', data: { flags: 0, tag: 'issue', value: 'letsencrypt.org' }, ttl: 300 },
      ];
      return base.map((r, i) => ({ ...r, id: hex32(z.id + offset + i), zone_id: z.id, comment: i === 0 ? '主站源站' : '', tags: i === 0 ? ['prod'] : [], proxiable: true, modified_on: daysAgo(i + 1), created_on: daysAgo(90) }));
    };
    this.state = {
      zones,
      dns: { [zones[0].id]: mkDns(zones[0], 1), [zones[1].id]: mkDns(zones[1], 20) },
      code: {
        'hello-worker': "export default {\n  async fetch(request, env, ctx) {\n    return new Response('Hello from FlareDeck Worker!\\n', {\n      headers: { 'content-type': 'text/plain; charset=utf-8' },\n    });\n  },\n};\n",
        'api-gateway': "export default {\n  async fetch(request, env) {\n    const url = new URL(request.url);\n    return Response.json({ ok: true, path: url.pathname });\n  },\n};\n",
      },
      collections: {},
    };
  }

  private jsonEnvelope(result: any, query?: Record<string, string | undefined>, allRows?: Row[]) {
    const info: Record<string, unknown> = { page: 1, per_page: 100, count: Array.isArray(result) ? result.length : 1, total_count: Array.isArray(result) ? result.length : 1, total_pages: 1 };
    if (allRows) {
      const page = Math.max(1, Number(query?.page) || 1);
      const perPage = Math.min(500, Math.max(1, Number(query?.per_page) || 25));
      const total = allRows.length;
      info.page = page; info.per_page = perPage; info.total_count = total;
      info.total_pages = Math.max(1, Math.ceil(total / perPage)); info.count = result.length;
      result = allRows.slice((page - 1) * perPage, page * perPage);
    }
    return { success: true, errors: [], messages: [], result, result_info: info };
  }

  handle(method: string, path: string, options: ApiRequestOptions = {}): { body: unknown; raw?: boolean } {
    const m = method.toUpperCase();
    const q = options.query || {};
    const body: any = options.rawBody !== undefined
      ? undefined
      : (options.body !== undefined ? options.body : undefined);
    const jsonBody = (b: unknown) => b as any;

    if (path === '/graphql' && m === 'POST') {
      const b: any = options.body || {};
      const ids: string[] = b.variables?.zones || this.state.zones.map((z) => z.id);
      const from = b.variables?.from;
      const rows = ids.map((id) => ({
        zoneTag: id,
        httpRequests1dGroups: Array.from({ length: 7 }, (_, i) => {
          const d = new Date(Date.now() - (6 - i) * 86400000).toISOString().slice(0, 10);
          const base = 42000 + ((i * 7919 + id.length * 131) % 26000);
          return { dimensions: { date: d }, sum: { requests: base, bytes: base * 840, cachedRequests: Math.round(base * 0.62), cachedBytes: Math.round(base * 840 * 0.7) } };
        }),
      })).map((z) => ({ ...z, httpRequests1dGroups: z.httpRequests1dGroups.filter((g) => !from || g.dimensions.date >= from) }));
      void daysAgo;
      return { body: { data: { viewer: { zones: rows } } }, raw: true };
    }

    if (path === '/user/tokens/verify' || path.endsWith('/tokens/verify')) {
      return { body: this.jsonEnvelope({ id: 'demo-token-id', status: 'active' }) };
    }
    if (path === '/zones' && m === 'GET') {
      let rows = this.state.zones.filter((z) => !q.name || z.name === q.name);
      return { body: this.jsonEnvelope(rows, q, rows) };
    }
    if (path === '/zones' && m === 'POST') {
      const z = { id: hex32(String(body?.name || randomUUID())), name: String(body?.name || '').toLowerCase(), status: 'pending', paused: false, created_on: nowIso() };
      this.state.zones.push(z);
      this.state.dns[z.id] = [];
      return { body: this.jsonEnvelope(z) };
    }

    const zoneMatch = path.match(/^\/zones\/([^/]+)(.*)$/);
    if (zoneMatch) {
      const zid = decodeURIComponent(zoneMatch[1]);
      const sub = zoneMatch[2] || '';
      const zone = this.state.zones.find((z) => z.id === zid);
      if (!zone) throw new DeckError('404 · 站点不存在', 404);
      if (!sub && m === 'GET') return { body: this.jsonEnvelope(zone) };
      if (!sub && (m === 'PATCH' || m === 'PUT')) { Object.assign(zone, body); zone.modified_on = nowIso(); return { body: this.jsonEnvelope(zone) }; }
      if (!sub && m === 'DELETE') { this.state.zones = this.state.zones.filter((z) => z.id !== zid); return { body: this.jsonEnvelope({ id: zid }) }; }
      if (sub.startsWith('/settings/ssl') || sub === '/ssl/universal/settings') {
        if (m === 'PATCH') Object.assign(zone.sslObj ||= { value: 'full' }, body);
        return { body: this.jsonEnvelope(zone.sslObj ||= { value: 'full', id: sub }) };
      }
      if (sub.startsWith('/dns_records')) {
        const list = this.state.dns[zid] ||= [];
        const rest = sub.slice('/dns_records'.length);
        if (!rest && m === 'GET') {
          let rows = list.filter((r) =>
            (!q.type || r.type === q.type) &&
            (!q.name || String(r.name).toLowerCase().includes(String(q.name).toLowerCase())) &&
            (!q.content || String(r.content).toLowerCase().includes(String(q.content).toLowerCase())) &&
            (q.proxied === undefined || q.proxied === '' || String(Boolean(r.proxied)) === q.proxied),
          );
          return { body: this.jsonEnvelope(rows, q, rows) };
        }
        if (!rest && m === 'POST') {
          const rec = { ...body, id: hex32(randomUUID()), zone_id: zid, modified_on: nowIso(), created_on: nowIso(), proxiable: true };
          list.push(rec);
          return { body: this.jsonEnvelope(rec) };
        }
        const rid = rest.match(/^\/([^/]+)$/)?.[1];
        const idx = list.findIndex((r) => r.id === rid);
        if (idx >= 0) {
          if (m === 'GET') return { body: this.jsonEnvelope(list[idx]) };
          if (m === 'PUT' || m === 'PATCH') { list[idx] = { ...list[idx], ...body, modified_on: nowIso() }; return { body: this.jsonEnvelope(list[idx]) }; }
          if (m === 'DELETE') { list.splice(idx, 1); return { body: this.jsonEnvelope({ id: rid }) }; }
        }
      }
    }

    const pg = path.match(/^\/(accounts\/[^/]+\/(?:tokens\/)?permission_groups|user\/(?:tokens\/)?permission_groups)$/);
    if (pg && m === 'GET') return { body: this.jsonEnvelope(PERMISSION_GROUPS, q, PERMISSION_GROUPS) };

    const tokensMatch = path.match(/^(\/(?:accounts\/[^/]+|user)\/tokens)(.*)$/);
    if (tokensMatch) {
      const list = seedCollections(this.state, tokensMatch[1] + '::tokens');
      const rest = tokensMatch[2];
      if (!rest && m === 'GET') return { body: this.jsonEnvelope(list, q, list) };
      if (!rest && m === 'POST') {
        const row = { ...jsonBody(options.body), id: hex32(randomUUID()), status: 'active', issued_on: nowIso(), modified_on: nowIso(), value: 'demo_new_token_value_9f8e7d6c5b' };
        list.unshift(row);
        return { body: this.jsonEnvelope(row) };
      }
      const roll = rest.match(/^\/([^/]+)\/value$/);
      if (roll && m === 'POST') return { body: this.jsonEnvelope({ value: 'demo_rolled_token_' + hex32(randomUUID()).slice(0, 16) }) };
      const tid = rest.match(/^\/([^/]+)$/)?.[1];
      const idx = list.findIndex((r) => r.id === tid);
      if (idx >= 0) {
        if (m === 'GET') return { body: this.jsonEnvelope(list[idx]) };
        if (m === 'PUT') { list[idx] = { ...list[idx], ...jsonBody(options.body), modified_on: nowIso() }; return { body: this.jsonEnvelope(list[idx]) }; }
        if (m === 'DELETE') { list.splice(idx, 1); return { body: this.jsonEnvelope({ id: tid }) }; }
      }
    }

    const mailMatch = path.match(/^(.*\/email\/routing)(.*)$/);
    if (mailMatch) {
      const base = mailMatch[1], sub = mailMatch[2];
      const stateMap = seedCollections(this.state, base + '::state');
      if (!stateMap.length) stateMap.push({ status: 'ready', enabled: true, name: 'Email Routing' });
      if (sub === '' && m === 'GET') return { body: this.jsonEnvelope(stateMap[0]) };
      if (sub.startsWith('/dns')) return { body: this.jsonEnvelope(seedCollections(this.state, base + '::dns').length ? seedCollections(this.state, base + '::dns') : seedInitial(base + '::dns', this.state)) };
      const rules = seedCollections(this.state, base + '::rules');
      if (sub === '/rules/catch_all') {
        if (!rules.length) rules.push({ id: 'catch-all', name: 'Catch all', enabled: false, actions: [{ type: 'drop' }], matchers: [{ type: 'all' }] });
        if (m === 'PUT') rules[0] = { ...rules[0], ...body };
        return { body: this.jsonEnvelope(rules[0]) };
      }
      if (sub === '/rules' && m === 'GET') return { body: this.jsonEnvelope(rules, q, rules) };
      if (sub === '/rules' && m === 'POST') { const r = { ...body, id: hex32(randomUUID()), tag: hex32(randomUUID()) }; rules.push(r); return { body: this.jsonEnvelope(r) }; }
      const rid = sub.match(/^\/rules\/([^/]+)$/)?.[1];
      if (rid) {
        const idx = rules.findIndex((r) => r.id === rid || r.tag === rid);
        if (idx >= 0) {
          if (m === 'GET') return { body: this.jsonEnvelope(rules[idx]) };
          if (m === 'PUT') { rules[idx] = { ...rules[idx], ...body }; return { body: this.jsonEnvelope(rules[idx]) }; }
          if (m === 'DELETE') { rules.splice(idx, 1); return { body: this.jsonEnvelope({ id: rid }) }; }
        }
      }
      if (sub.startsWith('/addresses') || path.includes('/email/routing/addresses')) {
        return { body: this.jsonEnvelope(seedInitial(base + '::addresses', this.state)) };
      }
    }

    if (path.includes('/workers/scripts/') && path.endsWith('/content')) {
      const name = path.split('/workers/scripts/')[1].split('/')[0];
      this.state.code[name] ||= 'export default { async fetch() { return new Response("ok"); } };\n';
      return { body: this.state.code[name], raw: true };
    }
    if (path.includes('/workers/scripts/') && path.split('/').pop() === 'schedules') {
      const key = path + '::cron';
      const arr = seedCollections(this.state, key).length ? seedCollections(this.state, key) : seedInitial(key, this.state, [{ cron: '0 4 * * *' }]);
      if (m === 'PUT') { arr.splice(0, arr.length, ...(Array.isArray(options.body) ? options.body : [])); }
      return { body: this.jsonEnvelope({ schedules: arr }) };
    }
    if (path.includes('/workers/scripts/') && path.endsWith('/subdomain')) {
      const key = path + '::sub';
      const arr = seedInitial(key, this.state, [{ enabled: true }]);
      if (m === 'POST') Object.assign(arr[0], body);
      return { body: this.jsonEnvelope(arr[0]) };
    }
    if (path.includes('/workers/scripts/') && path.endsWith('/script-settings')) {
      const key = path + '::settings';
      const arr = seedInitial(key, this.state, [{ placement: {}, tail_consumers: [], tags: ['demo'] }]);
      if (m === 'PATCH') Object.assign(arr[0], body);
      return { body: this.jsonEnvelope(arr[0]) };
    }
    if (path.includes('/workers/scripts/') && path.endsWith('/deployments')) {
      const key = path + '::wdeploy';
      const arr = seedInitial(key, this.state, [{ id: hex32('wd1'), strategy: 'percentage', versions: [{ version_id: '11111111-2222-4333-8444-5555555555aa', percentage: 100 }], created_on: daysAgo(1), annotations: {} }]);
      if (m === 'POST') arr.unshift({ ...(options.body as any), id: hex32(randomUUID()), created_on: nowIso() });
      return { body: this.jsonEnvelope({ deployments: arr }) };
    }
    if (path.includes('/workers/scripts/') && path.includes('/secrets')) {
      const list = seedCollections(this.state, path.split('/secrets')[0] + '/secrets');
      const sn = decodeURIComponent(path.split('/secrets/')[1] || '');
      if (sn) {
        const idx = list.findIndex((r) => r.name === sn);
        if (m === 'GET' && idx >= 0) return { body: this.jsonEnvelope({ name: list[idx].name, type: list[idx].type }) };
        if (m === 'DELETE' && idx >= 0) { list.splice(idx, 1); return { body: this.jsonEnvelope({}) }; }
      }
      if ((m === 'PUT' || m === 'POST') && body) {
        const existing = list.find((r) => r.name === body.name);
        if (existing) Object.assign(existing, body); else list.push(body);
        return { body: this.jsonEnvelope(body) };
      }
    }

    // Workers content PUT upload (multipart raw body): store raw text
    if (m === 'PUT' && path.includes('/workers/scripts/') && !path.endsWith('/schedules') && options.rawBody) {
      const name = path.split('/workers/scripts/')[1].split('/')[0];
      const text = Buffer.from(options.rawBody).toString('utf8');
      const parts = text.split(/\r?\n--[^\r\n]+/).map((p) => p.replace(/^[\r\n]+|[\r\n]+$/g, ''));
      const codePart = parts.filter((p) => p.includes('Content-Type') && !p.includes('application/json') && p.includes('\r\n\r\n')).map((p) => p.split(/\r?\n\r?\n/).slice(1).join('\n\n')).pop();
      this.state.code[name] = codePart || text;
      return { body: this.jsonEnvelope({ id: name, etag: hex32(randomUUID()), modified_on: nowIso() }) };
    }

    if (path.includes('/ai/run/')) {
      return { body: this.jsonEnvelope({ response: '这是 FlareDeck 演示模式生成的模拟回复（未调用真实模型）。收到请求：' + JSON.stringify(options.body || {}).slice(0, 300), usage: { neurons: 12.5 } }) };
    }
    if (path.endsWith('/ai/models/search')) {
      const models = [
        { id: '@cf/meta/llama-3.1-8b-instruct', task: { name: 'Text Generation' }, description: 'Meta Llama 3.1 8B 指令微调模型' },
        { id: '@cf/qwen/qwen1.5-14b-chat', task: { name: 'Text Generation' }, description: 'Qwen 多语言对话模型' },
        { id: '@cf/baai/bge-base-en-v1.5', task: { name: 'Text Embeddings' }, description: '文本向量嵌入模型' },
      ].filter((r) => !q.search || r.id.toLowerCase().includes(String(q.search).toLowerCase()));
      return { body: this.jsonEnvelope(models, q, models) };
    }

    return { body: this.genericCrud(m, path, options, body) };
  }

  private genericCrud(m: string, path: string, options: ApiRequestOptions, body: any): unknown {
    const depMatch = path.match(/^(.*\/deployments)\/([^/]+)\/(retry|rollback)$/);
    if (depMatch && m === 'POST') {
      return this.jsonEnvelope({ id: hex32(randomUUID()), url: 'https://redeploy.pages.dev', latest_stage: { status: 'success' }, environment: 'production', created_on: nowIso() });
    }
    const logsMatch = path.match(/\/deployments\/([^/]+)\/history\/logs$/);
    if (logsMatch) {
      return { __raw: true, data: [{ timestamp: nowIso(), level: 'info', message: '[demo] Build completed in 18.4s' }, { timestamp: nowIso(), level: 'info', message: '[demo] Deployment uploaded successfully' }] };
    }
    if (path.endsWith('/purge_build_cache') && m === 'POST') return { __raw: true, success: true, result: { purged: true } };

    const parts = path.split('/').filter(Boolean);
    // Find collection base (longest non-item path or explicit parent collection)
    let base = path;
    let itemKey: string | null = null;
    if (parts.length > 2) {
      const last = decodeURIComponent(parts[parts.length - 1]);
      const knownSub = ['token', 'configurations', 'connections', 'custom-domains', 'domains', 'deployments', 'routes', 'versions', 'model_aliases', 'logs', 'secrets', 'latest', 'settings'];
      if (knownSub.includes(parts[parts.length - 1]) || (m !== 'GET' || parts.length % 2 === 1)) {
        // heuristics below
      }
    }
    void base; void itemKey;

    // Special singular sub-resources
    const tail = parts[parts.length - 1];
    if (tail === 'token' && m === 'GET') return this.jsonEnvelope('demo_tunnel_connector_token_abc123');
    if (tail === 'configurations') {
      const key = path + '::cfg';
      const arr = seedInitial(key, this.state, [{ config: { ingress: [{ hostname: 'nas.example.com', service: 'http://192.168.2.10:8080' }, { service: 'http_status:404' }] } }]);
      if (m === 'PUT' && (body as any)?.config) arr[0] = { config: (body as any).config };
      return this.jsonEnvelope(arr[0]);
    }
    if (tail === 'connections' && m === 'GET') {
      return this.jsonEnvelope([{ id: 'conn-1', colo_name: 'HKG', client_ip: '198.51.100.2', opened_at: nowIso(), version: '2024.1.5' }]);
    }

    // Try collection by trimming trailing segments until a seeded or known collection matches
    const candidateBases = this.collectionCandidates(path);
    for (const cb of candidateBases) {
      const list = seedCollections(this.state, cb);
      const rest = decodeURIComponent(path.slice(cb.length));
      if (rest === '') {
        if (m === 'GET') {
          const key = path.split('/').pop() || 'item';
          if (path.endsWith('/workers/domains') || path.endsWith('/secrets')) return this.jsonEnvelope(list);
          return this.jsonEnvelope(list, options.query, list);
        }
        if (m === 'POST' || m === 'PUT') {
          const row = { ...(body || {}), id: (body as any)?.id || (body as any)?.name || randomUUID(), created_on: nowIso(), modified_on: nowIso() };
          void keyLabel(cb);
          list.push(row);
          return this.jsonEnvelope(row);
        }
      }
      if (rest.startsWith('/')) {
        const id = decodeURIComponent(rest.slice(1));
        const idx = list.findIndex((r) => String(r.id ?? r.name ?? r.domain ?? r.hostname ?? r.alias ?? r.version_id ?? '') === id);
        if (idx >= 0) {
          if (m === 'GET') return this.jsonEnvelope(list[idx]);
          if (m === 'PATCH' || m === 'PUT') { list[idx] = { ...list[idx], ...(body || {}), modified_on: nowIso() }; return this.jsonEnvelope(list[idx]); }
          if (m === 'DELETE') { list.splice(idx, 1); return this.jsonEnvelope({ id }); }
        }
        if (m === 'POST') { const row = { ...(body || {}), id: (body as any)?.id || randomUUID() }; list.push(row); return this.jsonEnvelope(row); }
      }
    }

    if (path.match(/\/workers\/workers\/[^/]+$/) && m === 'GET') {
      const name = decodeURIComponent(path.split('/').pop()!);
      const list = seedCollections(this.state, path.replace(/\/[^/]+$/, ''));
      return this.jsonEnvelope(list.find((r) => r.name === name) || { id: name, name });
    }
    if (path.match(/\/workers\/workers\/[^/]+\/versions\/latest$/)) {
      return this.jsonEnvelope(seedCollections(this.state, path.replace('/latest', ''))[0] || {});
    }
    if (path.match(/\/pages\/projects\/[^/]+$/) && m === 'GET') {
      const name = decodeURIComponent(path.split('/').pop()!);
      const list = seedCollections(this.state, path.replace(/\/[^/]+$/, ''));
      return this.jsonEnvelope(list.find((r) => r.name === name) || list[0]);
    }
    if (path.match(/\/pages\/projects\/[^/]+$/) && m === 'PATCH') {
      const name = decodeURIComponent(path.split('/').pop()!);
      const list = seedCollections(this.state, path.replace(/\/[^/]+$/, ''));
      const row = list.find((r) => r.name === name) || list[0];
      Object.assign(row, body);
      return this.jsonEnvelope(row);
    }
    return this.jsonEnvelope({ ok: true });
  }

  private collectionCandidates(path: string): string[] {
    const out: string[] = [];
    const knownTails = ['/domains/custom', '/custom-domains', '/model_aliases', '/teamnet/routes', '/teamnet/virtual_networks', '/zerotrust/routes/hostname', '/access/service_tokens', '/access/policies', '/access/apps', '/workers/domains', '/workers/scripts', '/workers/workers', '/pages/projects', '/r2/buckets', '/cfd_tunnel', '/registrar/registrations', '/ai-gateway/gateways'];
    for (const t of knownTails) {
      const idx = path.lastIndexOf(t);
      if (idx >= 0) out.push(path.slice(0, idx + t.length));
    }
    for (const suffix of ['/versions', '/deployments', '/secrets', '/logs', '/routes', '/domains', '/workerRoutes', '/ssl/certificate_packs', '/certificates']) {
      const idx = path.lastIndexOf(suffix);
      if (idx >= 0) out.push(path.slice(0, idx + suffix.length));
    }
    if (!out.length) {
      const parts = path.split('/');
      parts.pop();
      out.push(parts.join('/'));
    }
    return out;
  }
}

function keyLabel(s: string) { return s; }
function seedInitial(key: string, s: DemoState, rows?: Row[]): Row[] {
  if (s.collections[key]) return s.collections[key];
  if (rows) { s.collections[key] = rows; return rows; }
  if (key.endsWith('::dns')) {
    s.collections[key] = [
      { id: 'd1', type: 'MX', name: '@', content: 'route1.mx.cloudflare.net', priority: 11, ttl: 300 },
      { id: 'd2', type: 'TXT', name: '@', content: 'v=spf1 include:_spf.mx.cloudflare.net ~all', ttl: 300 },
    ];
    return s.collections[key];
  }
  if (key.endsWith('::addresses')) {
    s.collections[key] = [{ id: 'addr-1', email: 'admin@example.com', verified: '2024-06-01T00:00:00Z', created: daysAgo(200) }];
    return s.collections[key];
  }
  s.collections[key] = [];
  return s.collections[key];
}

export function createDemoClient(accountID = ACC_HEX): ApiClient {
  const store = sharedDemoState;
  return {
    accountID,
    allowWrites: true,
    root: '/accounts/' + accountID,
    base: 'https://api.cloudflare.com/client/v4',
    async request(method: string, path: string, options?: ApiRequestOptions): Promise<Uint8Array> {
      const res = store.handle(method, path, options);
      if (res.raw || typeof res.body === 'string') return new TextEncoder().encode(String(res.body));
      if ((res.body as any)?.__raw) {
        const { __raw, ...rest } = res.body as any;
        void __raw;
        return new TextEncoder().encode(JSON.stringify(rest));
      }
      return new TextEncoder().encode(JSON.stringify(res.body));
    },
    async json<T = any>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
      const res = store.handle(method, path, { body, query });
      if (res.raw || typeof res.body === 'string') return res.body as T;
      const b: any = res.body;
      if (b && typeof b === 'object' && '__raw' in b) { const { __raw, ...rest } = b; void __raw; return rest as T; }
      if (b && typeof b === 'object' && 'result' in b) return b.result as T;
      return b as T;
    },
  };
}

const sharedDemoState = new DemoStore();

const s3Objects = new Map<string, { bytes: Uint8Array; modified: string }>([
  ['welcome.md', { bytes: new TextEncoder().encode('# 欢迎使用 FlareDeck 演示 R2\n\n根目录示例对象，可直接下载或生成直链。\n'), modified: daysAgo(1) }],
  ['images/logo.png', { bytes: new TextEncoder().encode('DEMO PNG PLACEHOLDER IMAGE BYTES'), modified: daysAgo(2) }],
  ['docs/getting-started.md', { bytes: new TextEncoder().encode('# FlareDeck Demo Bucket\n\n这是演示存储桶中的 Markdown 对象。\n'), modified: daysAgo(5) }],
  ['backups/config.json', { bytes: new TextEncoder().encode(JSON.stringify({ demo: true, region: 'auto' }, null, 2)), modified: daysAgo(1) }],
]);

export class DemoS3Client extends R2S3Client {
  constructor() { super({ endpoint: 'https://demo.r2.cloudflarestorage.com', accessKey: 'demo', secretKey: 'demo' }); }

  override async list(_bucket: string, prefix = '', _continuation?: string) {
    const objects = [];
    const prefixes = new Set<string>();
    for (const [key, val] of s3Objects) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) prefixes.add(prefix + rest.slice(0, slash + 1));
      else objects.push({ key, size: val.bytes.byteLength, lastModified: val.modified, etag: 'demo-etag-' + key.length });
    }
    return { objects, prefixes: [...prefixes] };
  }

  override async getBytes(_bucket: string, key: string): Promise<Uint8Array> {
    const obj = s3Objects.get(key);
    if (!obj) throw new Error('对象不存在: ' + key);
    return obj.bytes;
  }

  override async putFile(_bucket: string, key: string, filePath: string): Promise<string> {
    s3Objects.set(key, { bytes: fs.readFileSync(filePath), modified: nowIso() });
    return 'demo-etag-' + s3Objects.size;
  }

  override async remove(_bucket: string, key: string): Promise<void> {
    s3Objects.delete(key);
  }

  override presign(_bucket: string, key: string, _method: 'GET' | 'PUT' = 'GET', _expires = 3600, publicUrl?: string): string {
    return (publicUrl || 'https://pub-demo.r2.dev') + '/' + key;
  }
}
