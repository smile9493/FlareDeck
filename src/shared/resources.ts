import type { Product, ResourceKind, Row } from './types';

export interface ResourceSpec {
  labelZh: string;
  labelEn: string;
  product: Product;
  create?: 'POST' | 'PUT';
  update?: 'PATCH' | 'PUT' | 'POST';
  canDelete: boolean;
  path(accountRoot: string, parent: string, zoneId: string): string;
  fixedQuery?: Record<string, string>;
  paginated: boolean;
  cursorMode?: boolean;
  idOf(row: Row): string;
  title(row: Row): string;
  subtitle(row: Row): string;
  bodyPath?: boolean;
}

const text = (row: Row, keys: string[]) => {
  for (const k of keys) {
    const v = k.split('.').reduce<any>((acc, part) => acc?.[part], row);
    if (v !== undefined && v !== null && v !== '') return typeof v === 'string' ? v : String(v);
  }
  return '';
};

const joinSub = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');
const simpleId = (row: Row) => String(row.id ?? '');

function spec(partial: Partial<ResourceSpec> & Pick<ResourceSpec, 'path'>): ResourceSpec {
  return {
    labelZh: '资源', labelEn: 'Resources', product: 'domains',
    canDelete: true, paginated: true,
    idOf: (row) => simpleId(row) || String(row.name ?? row.domain ?? row.hostname ?? ''),
    title: (row) => text(row, ['name', 'domain_name', 'domain', 'hostname', 'pattern', 'title', 'alias', 'id']),
    subtitle: (row) => joinSub(text(row, ['status', 'type', 'environment']), text(row, ['modified_on', 'created_on', 'created_at'])),
    ...partial,
  };
}

export const RESOURCE_SPECS: Record<ResourceKind, ResourceSpec> = {
  zones: spec({ labelZh: '站点', labelEn: 'Sites', path: () => '/zones', update: 'PATCH', bodyPath: false }),
  registrar: spec({ labelZh: '域名注册', labelEn: 'Registrar', path: (r) => r + '/registrar/registrations', product: 'registrar', canDelete: false, cursorMode: true, fixedQuery: { sort_by: 'registry_expires_at', direction: 'asc' }, idOf: (r) => text(r, ['domain_name', 'name', 'domain']), title: (r) => text(r, ['domain_name', 'name']), subtitle: (r) => joinSub(text(r, ['registry_expires_at', 'expires_at']), text(r, ['status'])) }),
  buckets: spec({ labelZh: 'R2 存储桶', labelEn: 'R2 buckets', path: (r) => r + '/r2/buckets', product: 'r2', create: 'POST', update: 'PATCH', cursorMode: true, subtitle: (r) => joinSub(text(r, ['location']), text(r, ['storage_class'])) }),
  bucketDomains: spec({ labelZh: '存储桶自定义域', labelEn: 'Bucket domains', path: (_r, p) => p + '/domains/custom', product: 'r2', create: 'POST', update: 'PUT', paginated: false, idOf: (r) => text(r, ['domain', 'hostname']), title: (r) => text(r, ['domain', 'hostname']) }),
  workers: spec({ labelZh: 'Workers', labelEn: 'Workers', path: (r) => r + '/workers/workers', product: 'workers', create: 'POST', update: 'PATCH' }),
  scripts: spec({ labelZh: '已部署脚本', labelEn: 'Deployed scripts', path: (r) => r + '/workers/scripts', product: 'workers', create: 'PUT', paginated: false, canDelete: true }),
  versions: spec({ labelZh: '版本', labelEn: 'Versions', path: (_r, p) => p + '/versions', product: 'workers', create: 'POST', canDelete: true }),
  deployments: spec({ labelZh: '部署历史', labelEn: 'Deployments', path: (_r, p) => p + '/deployments', product: 'workers', create: 'POST', canDelete: false, paginated: false, title: (r) => text(r, ['id']) }),
  workerDomains: spec({ labelZh: 'Worker 自定义域', labelEn: 'Worker domains', path: (r) => r + '/workers/domains', product: 'workers', create: 'PUT', update: 'PUT', paginated: false, idOf: (r) => text(r, ['id']), title: (r) => text(r, ['hostname']) }),
  workerRoutes: spec({ labelZh: 'Worker 路由', labelEn: 'Worker routes', path: (_r, _p, z) => `/zones/${z}/workers/routes`, product: 'workers', create: 'POST', update: 'PUT', paginated: false, title: (r) => text(r, ['pattern']) }),
  pages: spec({ labelZh: 'Pages 项目', labelEn: 'Pages projects', path: (r) => r + '/pages/projects', product: 'pages', create: 'POST', update: 'PATCH', idOf: (r) => String(r.name ?? r.id ?? ''), title: (r) => text(r, ['name']), subtitle: (r) => joinSub(text(r, ['production_branch']), text(r, ['latest_deployment.latest_stage.status'])) }),
  pageDomains: spec({ labelZh: 'Pages 域名', labelEn: 'Pages domains', path: (_r, p) => p + '/domains', product: 'pages', create: 'POST', update: 'PATCH', idOf: (r) => String(r.name ?? r.id ?? ''), title: (r) => text(r, ['name']) }),
  pageBuilds: spec({ labelZh: 'Pages 部署', labelEn: 'Pages deployments', path: (_r, p) => p + '/deployments', product: 'pages', create: 'POST', canDelete: false, subtitle: (r) => joinSub(text(r, ['environment']), text(r, ['latest_stage.status']), text(r, ['url'])) }),
  gateways: spec({ labelZh: 'AI 网关', labelEn: 'AI Gateways', path: (r) => r + '/ai-gateway/gateways', product: 'gateway', create: 'POST', update: 'PATCH', subtitle: (r) => joinSub(text(r, ['cache_ttl']), text(r, ['created_at'])) }),
  gatewayDomains: spec({ labelZh: '网关域名', labelEn: 'Gateway domains', path: (_r, p) => p + '/custom-domains', product: 'gateway', create: 'POST', update: 'PUT', idOf: (r) => text(r, ['hostname']), title: (r) => text(r, ['hostname']) }),
  logs: spec({ labelZh: '请求日志', labelEn: 'Request logs', path: (_r, p) => p + '/logs', product: 'gateway', update: 'PATCH', canDelete: false, title: (r) => text(r, ['model', 'provider', 'id']) }),
  routes: spec({ labelZh: '动态路由', labelEn: 'Dynamic routes', path: (_r, p) => p + '/routes', product: 'gateway', create: 'POST', update: 'PATCH' }),
  routeVersions: spec({ labelZh: '路由版本', labelEn: 'Route versions', path: (_r, p) => p + '/versions', product: 'gateway', create: 'POST', idOf: (r) => text(r, ['version_id', 'id']), canDelete: false }),
  routeDeployments: spec({ labelZh: '路由部署', labelEn: 'Route deployments', path: (_r, p) => p + '/deployments', product: 'gateway', create: 'POST', idOf: (r) => text(r, ['deployment_id', 'id']), canDelete: false }),
  aliases: spec({ labelZh: '模型别名', labelEn: 'Model aliases', path: (_r, p) => p + '/model_aliases', product: 'gateway', create: 'POST', update: 'PUT', idOf: (r) => String(r.alias ?? r.name ?? r.id ?? ''), title: (r) => text(r, ['alias', 'name']) }),
  certificates: spec({ labelZh: '边缘证书', labelEn: 'Edge certificates', path: (_r, _p, z) => `/zones/${z}/ssl/certificate_packs`, canDelete: false, title: (r) => (Array.isArray(r.hosts) ? r.hosts[0] : '') || String(r.id ?? '') }),
  origins: spec({ labelZh: '源站证书', labelEn: 'Origin certificates', path: () => '/certificates', canDelete: false, fixedQuery: {}, title: (r) => (Array.isArray(r.hostnames) ? r.hostnames[0] : '') || String(r.id ?? '') }),
  secrets: spec({ labelZh: '加密变量', labelEn: 'Secrets', path: (_r, p) => p + '/secrets', product: 'workers', create: 'PUT', update: 'PUT', paginated: false, idOf: (r) => String(r.name ?? ''), title: (r) => String(r.name ?? '') }),
  tunnels: spec({ labelZh: '隧道', labelEn: 'Tunnels', path: (r) => r + '/cfd_tunnel', product: 'tunnel', create: 'POST', update: 'PATCH', fixedQuery: { is_deleted: 'false' }, subtitle: (r) => joinSub(text(r, ['status']), text(r, ['created_at'])) }),
  tunnelRoutes: spec({ labelZh: '私网路由', labelEn: 'Private routes', path: (r) => r + '/teamnet/routes', product: 'tunnel', create: 'POST', update: 'PATCH' }),
  virtualNetworks: spec({ labelZh: '虚拟网络', labelEn: 'Virtual networks', path: (r) => r + '/teamnet/virtual_networks', product: 'tunnel', create: 'POST', update: 'PATCH' }),
  privateHostnames: spec({ labelZh: '私有主机名路由', labelEn: 'Private hostnames', path: (r) => r + '/zerotrust/routes/hostname', product: 'tunnel', create: 'POST', update: 'PATCH' }),
  accessApps: spec({ labelZh: 'Access 应用', labelEn: 'Access apps', path: (r) => r + '/access/apps', product: 'access', create: 'POST', update: 'PUT' }),
  accessPolicies: spec({ labelZh: 'Access 策略', labelEn: 'Access policies', path: (r) => r + '/access/policies', product: 'access', create: 'POST', update: 'PUT' }),
  serviceTokens: spec({ labelZh: '服务令牌', labelEn: 'Service tokens', path: (r) => r + '/access/service_tokens', product: 'access', create: 'POST', update: 'PUT' }),
};

export const NO_PAGINATION = new Set<ResourceKind>([
  'scripts', 'workerRoutes', 'deployments', 'bucketDomains', 'secrets', 'workerDomains',
]);

export function decodeResourcePage(kind: ResourceKind, data: any, pageNumber: number): import('./types').PageResult {
  const value = data?.result ?? data?.data;
  if (value === undefined) throw new Error('响应格式异常，请刷新 / Unexpected response');
  const keys = ['buckets', 'domains', 'items', 'deployments', 'routes', 'versions', 'registrations', 'aliases', 'model_aliases'];
  let rows: Row[] = [];
  if (Array.isArray(value)) rows = value;
  else if (value && typeof value === 'object') {
    for (const k of keys) if (Array.isArray(value[k])) { rows = value[k]; break; }
  }
  const info = data?.result_info && typeof data.result_info === 'object' ? data.result_info : (typeof data?.data === 'object' ? data.data : {});
  const after = info.cursor || info.next_cursor || null;
  const total = typeof info.total_count === 'number' ? info.total_count : null;
  const perPage = Number(info.per_page) || 25;
  const totalPages = Number(info.total_pages) || null;
  let more = false;
  if (RESOURCE_SPECS[kind].cursorMode) more = Boolean(after);
  else if (totalPages) more = pageNumber < totalPages;
  else if (total !== null) more = pageNumber * perPage < total;
  else if (!NO_PAGINATION.has(kind)) more = perPage > 0 && rows.length === perPage;
  return { rows, cursor: after, more, total, page: pageNumber };
}
