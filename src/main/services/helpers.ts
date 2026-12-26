import { DeckError } from '../../shared/client';
import type { ApiClient } from '../../shared/client';
import type { PageResult, Row } from '../../shared/types';

export function seg(value: unknown): string {
  const s = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  if (!s || s.trim() !== s || s === '.' || s === '..' || s.startsWith('/') || s.startsWith('\\')) {
    throw new DeckError('无效的资源标识 / Invalid resource identifier');
  }
  return encodeURIComponent(s);
}

export function assertWrites(api: ApiClient): void {
  if (!api.allowWrites) throw DeckError.denied();
}

export function isObj(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function asRow(value: unknown): Row {
  return isObj(value) ? value : {};
}

export function toRows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter(isObj) : [];
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function decodeJson(bytes: Uint8Array): any {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw DeckError.unexpected();
  }
}

export function unwrapResult(parsed: any): any {
  if (isObj(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'result')) return parsed.result;
  return parsed;
}

export function checkEnvelope(env: any): void {
  if (isObj(env) && env.success === false) {
    const first = Array.isArray(env.errors) ? env.errors[0] : undefined;
    throw new DeckError(first?.message ? String(first.message) : 'Cloudflare 请求失败 / Cloudflare request failed', undefined, first?.code);
  }
}

export async function getEnvelope(api: ApiClient, path: string, query?: Record<string, string | undefined>) {
  const env = decodeJson(await api.request('GET', path, { query }));
  checkEnvelope(env);
  return env;
}

export function envelopeRows(env: any): Row[] {
  const result = isObj(env) && 'result' in env ? env.result : env?.data;
  if (Array.isArray(result)) return toRows(result);
  if (isObj(result)) {
    for (const key of ['models', 'items', 'rows']) {
      if (Array.isArray(result[key])) return toRows(result[key]);
    }
  }
  return [];
}

export function pageFromEnvelope<T = Row>(env: any, pageNumber: number, perPage: number, rows?: T[]): PageResult<T> {
  const list = (rows ?? envelopeRows(env)) as T[];
  const info = isObj(env?.result_info) ? env.result_info : isObj(env?.data) && !Array.isArray(env?.data) ? env.data : {};
  const total = typeof info.total_count === 'number' ? info.total_count : typeof info.count === 'number' ? info.count : null;
  const totalPages = Number(info.total_pages) || null;
  const effectivePer = Number(info.per_page) || perPage;
  const cursor = info.cursor || info.next_cursor || null;
  let more: boolean;
  if (info.cursor !== undefined || info.next_cursor !== undefined) more = Boolean(cursor);
  else if (totalPages) more = pageNumber < totalPages;
  else if (total !== null) more = pageNumber * effectivePer < total;
  else more = effectivePer > 0 && list.length === effectivePer;
  return { rows: list, cursor, more, total, page: pageNumber };
}

export function matchesSubset(expected: unknown, actual: unknown): boolean {
  if (isObj(expected)) {
    if (!isObj(actual)) return false;
    return Object.keys(expected).every((k) => matchesSubset(expected[k], actual[k]));
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    return expected.every((v, i) => matchesSubset(v, actual[i]));
  }
  return expected === actual;
}

export function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function buildMultipart(
  parts: { name: string; filename?: string; contentType: string; body: Uint8Array | string }[],
): { bytes: Buffer; contentType: string } {
  const boundary = '----FlareDeck' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const disposition = `Content-Disposition: form-data; name="${p.name}"` + (p.filename ? `; filename="${p.filename}"` : '');
    chunks.push(Buffer.from(`--${boundary}\r\n${disposition}\r\nContent-Type: ${p.contentType}\r\n\r\n`, 'utf8'));
    chunks.push(Buffer.isBuffer(p.body) ? p.body : typeof p.body === 'string' ? Buffer.from(p.body, 'utf8') : Buffer.from(p.body));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { bytes: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

export function extractWorkerCode(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('--') || !/Content-Disposition:/i.test(text)) return text;
  const firstLine = trimmed.split(/\r?\n/, 1)[0];
  const boundary = firstLine.slice(2).trim();
  if (!boundary) return text;
  const parts: { headers: string; body: string }[] = [];
  for (const chunk of text.split('--' + boundary)) {
    const part = chunk.replace(/^\r?\n/, '');
    if (!part || part.startsWith('--') || !/Content-Disposition:/i.test(part)) continue;
    const match = part.match(/\r?\n\r?\n/);
    if (!match || match.index === undefined) continue;
    const headers = part.slice(0, match.index);
    const sepLength = match[0].length;
    const body = part.slice(match.index + sepLength).replace(/\r?\n$/, '');
    parts.push({ headers, body });
  }
  if (!parts.length) return text;
  const nonMeta = parts.filter((p) => !/name="metadata"/i.test(p.headers));
  const pool = nonMeta.length ? nonMeta : parts;
  const plain = pool.find((p) => !/filename=/i.test(p.headers));
  const chosen = plain ?? [...pool].sort((a, b) => b.body.length - a.body.length)[0];
  return chosen.body;
}

export function requireNonEmpty(value: unknown, message: string): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new DeckError(message);
  return s;
}
