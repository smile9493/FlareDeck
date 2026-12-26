export interface ApiRequestOptions {
  query?: Record<string, string | undefined>;
  body?: unknown;
  contentType?: string;
  rawBody?: Uint8Array | string | Buffer;
  purpose?: string;
}

export interface PageEnvelope<T = Record<string, any>> {
  rows: T[];
  cursor?: string | null;
  more: boolean;
  total?: number | null;
  page?: number;
}

export interface ApiClient {
  readonly accountID: string;
  readonly allowWrites: boolean;
  readonly root: string;
  readonly base: string;
  readonly product?: string;
  request(method: string, path: string, options?: ApiRequestOptions): Promise<Uint8Array>;
  json<T = any>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T>;
}

export class DeckError extends Error {
  status?: number;
  code?: string | number;
  zh?: string;
  en?: string;

  constructor(message: string, status?: number, code?: string | number, zh?: string, en?: string) {
    super(message);
    this.name = 'DeckError';
    this.status = status;
    this.code = code;
    this.zh = zh;
    this.en = en;
  }

  static readonly denied = () =>
    new DeckError('此凭证只读，请先在账户设置中允许修改 (Read-only credential. Enable changes in account settings.)', undefined, undefined,
      '此凭证只读，请先在账户设置中允许修改', 'Read-only credential. Enable changes in account settings.');
  static readonly conflict = () =>
    new DeckError('资源已更改，请刷新后再操作 (Resource changed; refresh before editing)', 409, 'CONFLICT');
  static readonly unexpected = () => new DeckError('响应格式异常，请刷新 (Unexpected response)', undefined, 'BAD_RESPONSE');
}
