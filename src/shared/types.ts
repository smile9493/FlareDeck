export type Row = Record<string, any>;
export type Language = 'zh' | 'en';
export type ThemeMode = 'dark' | 'light';

export type Product =
  | 'domains' | 'registrar' | 'redirects' | 'tunnel' | 'access' | 'r2' | 'email'
  | 'workers' | 'pages' | 'gateway' | 'inference' | 'accountTokens' | 'userTokens';

export const PRODUCTS: { id: Product; label: string }[] = [
  { id: 'domains', label: 'DNS · SSL/TLS' },
  { id: 'registrar', label: 'Registrar' },
  { id: 'redirects', label: 'Bulk Redirects' },
  { id: 'tunnel', label: 'Tunnel' },
  { id: 'access', label: 'Access' },
  { id: 'r2', label: 'R2' },
  { id: 'email', label: 'Email Routing' },
  { id: 'workers', label: 'Workers' },
  { id: 'pages', label: 'Pages' },
  { id: 'gateway', label: 'AI Gateway' },
  { id: 'inference', label: 'Workers AI' },
  { id: 'accountTokens', label: 'Account API Tokens' },
  { id: 'userTokens', label: 'User API Tokens' },
];

export type Integration = 'r2' | 'tailscale' | 'headscale' | 'pangolin' | 'resend';

export interface TokenInput {
  id: string;
  label: string;
  secret: string;
  writes: boolean;
  isDefault: boolean;
  allFeatures: boolean;
  products: Product[];
}

export interface TokenView extends Omit<TokenInput, 'secret'> {
  hasSecret: boolean;
}

export interface ConnectionInput {
  secret: string;
  accessKey: string;
  origin: string;
  resource: string;
  observe: string;
  schedule: string;
  writes: boolean;
}

export interface ConnectionView extends Omit<ConnectionInput, 'secret'> {
  hasSecret: boolean;
}

export interface AccountInput {
  id?: string;
  label: string;
  accountID: string;
  proxy?: string;
  tokens: TokenInput[];
  connections?: Partial<Record<Integration, ConnectionInput>>;
}

export interface AccountView {
  id: string;
  label: string;
  accountID: string;
  proxy: string;
  effectiveProxy: string;
  tokens: TokenView[];
  connections: Partial<Record<Integration, ConnectionView>>;
}

export interface AppSettings {
  language: Language;
  theme: ThemeMode;
  appProxy: string;
  showApiTokens: boolean;
}

export interface WorkspaceView {
  accounts: AccountView[];
  selected: string | null;
  settings: AppSettings;
  demo: boolean;
}

export interface Zone {
  id: string;
  name: string;
  status?: string;
  plan?: string;
  paused?: boolean;
  name_servers?: string[];
  original_name_servers?: string[];
  created_on?: string;
  modified_on?: string;
  [key: string]: unknown;
}

export interface DNSRecord {
  id: string;
  type: string;
  name: string;
  content?: string;
  ttl: number;
  proxied?: boolean;
  proxiable?: boolean;
  priority?: number;
  comment?: string;
  tags?: string[];
  data?: Record<string, unknown>;
  modified_on?: string;
  [key: string]: unknown;
}

export interface DNSDraft {
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied: boolean;
  priority: number;
  comment: string;
  tags: string;
  dataText: string;
}

export interface PageResult<T = Row> {
  rows: T[];
  cursor?: string | null;
  more: boolean;
  total?: number | null;
  page?: number;
}

export type ResourceKind =
  | 'zones' | 'registrar' | 'buckets' | 'bucketDomains' | 'workers' | 'scripts'
  | 'versions' | 'deployments' | 'workerDomains' | 'workerRoutes' | 'pages'
  | 'pageDomains' | 'pageBuilds' | 'gateways' | 'gatewayDomains' | 'logs'
  | 'routes' | 'routeVersions' | 'routeDeployments' | 'aliases' | 'certificates'
  | 'origins' | 'secrets' | 'tunnels' | 'tunnelRoutes' | 'virtualNetworks'
  | 'accessApps' | 'accessPolicies' | 'serviceTokens' | 'privateHostnames';

export interface OverviewTrafficPoint {
  date: string;
  requests: number;
  bytes: number;
  cachedRequests: number;
  cachedBytes: number;
}

export interface OverviewData {
  zones: { zone: Zone; series: OverviewTrafficPoint[] }[];
  expiringDomains: { name: string; expiresAt: string; daysLeft: number; autoRenew?: boolean }[];
  tunnels: { id: string; name: string; status: string; connections: number }[];
  pagesDeployments: { project: string; url: string; status: string; environment: string; createdOn: string }[];
  warnings: string[];
}

export interface PermissionGroup {
  id: string;
  name: string;
  category: string;
  scopes: string[];
  selectable: boolean;
}

export interface TokenPolicyInput {
  id: string;
  scope: 'com.cloudflare.api.account' | 'com.cloudflare.api.account.zone' | 'com.cloudflare.api.user';
  target: 'selected' | 'accountZones' | 'everywhere';
  resources: string[];
  permissions: string[];
  deny: boolean;
}

export interface TokenDraftInput {
  name: string;
  policies: TokenPolicyInput[];
  starts?: string;
  expires?: string;
  includeIPs: string;
  excludeIPs: string;
}

export interface S3Object {
  key: string;
  size: number;
  lastModified: string;
  etag: string;
  storageClass?: string;
}

export type OwnerKind = 'account' | 'user';
export type PagesEnvironment = 'production' | 'preview';
