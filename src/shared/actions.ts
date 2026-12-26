import type {
  AccountInput, DNSDraft, DNSRecord, Integration, Language, OverviewData, PageResult,
  PagesEnvironment, PermissionGroup, Product, ResourceKind, Row, S3Object, ThemeMode,
  TokenDraftInput, WorkspaceView, Zone,
} from './types';

type Pair<I, O> = { input: I; output: O };

export interface ActionMap {
  'app:state': Pair<void, WorkspaceView>;
  'app:settings': Pair<Partial<{ language: Language; theme: ThemeMode; appProxy: string; showApiTokens: boolean }>, WorkspaceView>;
  'app:demo': Pair<{ enabled: boolean }, WorkspaceView>;
  'account:save': Pair<{ account: AccountInput }, WorkspaceView>;
  'account:delete': Pair<{ id: string }, WorkspaceView>;
  'account:select': Pair<{ id: string }, WorkspaceView>;
  'account:verify': Pair<{ accountId?: string; product?: Product }, { tokenId: string; status: string }>;

  'overview:get': Pair<{ accountId?: string }, OverviewData>;

  'zone:list': Pair<{ query?: string; page?: number; perPage?: number; status?: string }, PageResult<Zone>>;
  'zone:create': Pair<{ name: string }, Zone>;
  'zone:update': Pair<{ zoneId: string; paused?: boolean }, Zone>;
  'zone:delete': Pair<{ zoneId: string; confirmation: string }, true>;
  'zone:ssl': Pair<{ zoneId: string }, { ssl: Row; universal: Row }>;
  'zone:setSsl': Pair<{ zoneId: string; value: string }, Row>;

  'dns:list': Pair<{
    zoneId: string; type?: string; name?: string; content?: string;
    proxied?: boolean; page?: number; perPage?: number;
  }, PageResult<DNSRecord>>;
  'dns:search': Pair<{ query: string }, { zone: Zone; record: DNSRecord }[]>;
  'dns:save': Pair<{ zoneId: string; zoneName: string; recordId?: string; draft: DNSDraft; original?: DNSRecord }, DNSRecord>;
  'dns:delete': Pair<{ zoneId: string; recordId: string; name: string; confirmation: string }, true>;
  'dns:bulkProxy': Pair<{ zoneId: string; recordIds: string[]; proxied: boolean }, { updated: number; failed: string[] }>;
  'dns:import': Pair<{ zoneId: string; zoneName: string; bind: string }, { created: number; failed: string[] }>;
  'dns:export': Pair<{ zoneId: string; zoneName: string }, { bind: string }>;
  'dns:publicCheck': Pair<{ name: string; type: string }, Row>;

  'resource:list': Pair<{
    kind: ResourceKind; parent?: string; zoneId?: string;
    page?: number; cursor?: string; query?: Record<string, string>;
  }, PageResult>;
  'resource:save': Pair<{
    kind: ResourceKind; parent?: string; zoneId?: string;
    row?: Row; payload: Row;
  }, { row: Row; notice?: string }>;
  'resource:delete': Pair<{
    kind: ResourceKind; parent?: string; zoneId?: string;
    row: Row; confirmation: string;
  }, true>;

  'worker:code': Pair<{ name: string }, { code: string }>;
  'worker:upload': Pair<{
    name: string; code: string; mainModule?: string;
    compatibilityDate?: string; compatibilityFlags?: string[];
  }, Row>;
  'worker:controls': Pair<{ name: string }, { schedules: Row[]; subdomain: Row; settings: Row; deployments: Row; versions: Row[] }>;
  'worker:setSchedules': Pair<{ name: string; crons: string[] }, true>;
  'worker:setSubdomain': Pair<{ name: string; enabled: boolean }, Row>;
  'worker:traffic': Pair<{
    name: string; first: string; second: string; percentage: number; message?: string;
  }, true>;

  'pages:patch': Pair<{ name: string; body: Row; expected?: Row }, Row>;
  'pages:deploy': Pair<{ name: string; branch: string }, Row>;
  'pages:deploymentAction': Pair<{
    name: string; deploymentId: string; action: 'retry' | 'rollback';
  }, Row>;
  'pages:logs': Pair<{ name: string; deploymentId: string }, Row>;
  'pages:purgeCache': Pair<{ name: string }, true>;

  'tunnel:token': Pair<{ id: string }, { token: string }>;
  'tunnel:config': Pair<{ id: string }, Row>;
  'tunnel:saveConfig': Pair<{ id: string; config: Row; expected?: Row }, Row>;
  'tunnel:connections': Pair<{ id: string }, Row>;

  'email:overview': Pair<{ zoneId: string }, { status: Row; dns: Row[]; rules: Row[]; catchAll: Row; addresses: Row[] }>;
  'email:saveRule': Pair<{
    zoneId: string; zoneName: string; catchAll: boolean; original?: Row;
    draft: { name: string; alias: string; action: string; destination: string; worker: string; enabled: boolean };
  }, Row>;

  's3:list': Pair<{ bucket: string; prefix?: string; continuation?: string }, { objects: S3Object[]; prefixes: string[]; nextContinuation?: string }>;
  's3:upload': Pair<{ bucket: string; key: string; filePath: string }, { etag: string }>;
  's3:download': Pair<{ bucket: string; key: string }, { saved: boolean; filePath?: string }>;
  's3:delete': Pair<{ bucket: string; key: string; etag?: string }, true>;
  's3:presign': Pair<{
    bucket: string; key: string; method?: 'GET' | 'PUT';
    expires?: number; publicUrl?: string;
  }, { url: string }>;

  'ai:models': Pair<{ search?: string; page?: number; perPage?: number }, PageResult>;
  'ai:run': Pair<{ model: string; body: Row }, Row>;

  'token:permissionGroups': Pair<{ owner: 'account' | 'user' }, PermissionGroup[]>;
  'token:list': Pair<{ owner: 'account' | 'user'; page?: number; perPage?: number }, PageResult>;
  'token:save': Pair<{ owner: 'account' | 'user'; draft: TokenDraftInput; id?: string; snapshot?: Row }, { row: Row; secret?: string }>;
  'token:delete': Pair<{ owner: 'account' | 'user'; id: string; confirmation: string }, true>;
  'token:roll': Pair<{ owner: 'account' | 'user'; id: string }, { secret: string }>;

  'dialog:pickFile': Pair<{ title?: string } | undefined, { filePath: string | null }>;
  'dialog:saveText': Pair<{ defaultName: string; content: string }, { saved: boolean; filePath?: string }>;
}
