import crypto from 'node:crypto';
import fs from 'node:fs';
import { fetch } from 'undici';
import type { S3Object } from '../shared/types';

const enc = encodeURIComponent;
export const s3Escape = (s: string) => enc(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export const sha256Hex = (data: Uint8Array | string) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key: Uint8Array | string, value: string) => crypto.createHmac('sha256', key).update(value, 'utf8').digest();

export interface S3Options {
  endpoint: string;
  accessKey: string;
  secretKey: string;
  region?: string;
}

export function signingKey(secret: string, date: string, region: string): Buffer {
  const kDate = hmac('AWS4' + secret, date);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  return hmac(kService, 'aws4_request');
}

function amzDates(now = new Date()) {
  const iso = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return { day: iso.slice(0, 8), timestamp: iso };
}

function canonicalUri(bucket: string, key?: string): string {
  return '/' + bucket + (key ? '/' + key.split('/').map(s3Escape).join('/') : '');
}

export function signHeaders(
  opts: S3Options, method: string, bucket: string, key: string | undefined,
  query: Record<string, string>, body: Uint8Array, extraHeaders: Record<string, string> = {}, now = new Date(),
): { url: string; headers: Record<string, string> } {
  const region = opts.region || 'auto';
  const base = opts.endpoint.replace(/\/$/, '');
  const u = new URL(base);
  const uri = canonicalUri(bucket, key);
  const qs = Object.keys(query).sort().map((k) => s3Escape(k) + '=' + s3Escape(query[k])).join('&');
  u.pathname = uri;
  u.search = qs;
  const { day, timestamp } = amzDates(now);
  const digest = sha256Hex(body);
  const headers: Record<string, string> = {
    host: u.host,
    'x-amz-content-sha256': digest,
    'x-amz-date': timestamp,
    ...extraHeaders,
  };
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v.trim();
  const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join('');
  const canonicalRequest = [method, uri, qs, canonicalHeaders, names.join(';'), digest].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', timestamp, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = crypto.createHmac('sha256', signingKey(opts.secretKey, day, region)).update(toSign).digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${opts.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return { url: u.toString(), headers };
}

export function presignUrl(opts: S3Options, method: string, bucket: string, key: string, expires = 3600, now = new Date()): string {
  const region = opts.region || 'auto';
  const u = new URL(opts.endpoint.replace(/\/$/, '') + canonicalUri(bucket, key));
  const { day, timestamp } = amzDates(now);
  const scope = `${day}/${region}/s3/aws4_request`;
  const params: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${opts.accessKey}/${scope}`,
    'X-Amz-Date': timestamp,
    'X-Amz-Expires': String(Math.min(604800, Math.max(1, expires))),
    'X-Amz-SignedHeaders': 'host',
  };
  const qs = Object.keys(params).sort().map((k) => s3Escape(k) + '=' + s3Escape(params[k])).join('&');
  const canonicalRequest = [method, canonicalUri(bucket, key), qs, `host:${u.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', timestamp, scope, sha256Hex(canonicalRequest)].join('\n');
  const sig = crypto.createHmac('sha256', signingKey(opts.secretKey, day, region)).update(toSign).digest('hex');
  return `${u.origin}${canonicalUri(bucket, key)}?${qs}&X-Amz-Signature=${sig}`;
}

function decodeEntities(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decodeEntities(m[1]) : '';
};

export function parseListBucketXml(xml: string): { objects: S3Object[]; prefixes: string[]; nextContinuation?: string } {
  const objects: S3Object[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1];
    objects.push({
      key: tag(block, 'Key'),
      size: Number(tag(block, 'Size')) || 0,
      lastModified: tag(block, 'LastModified'),
      etag: tag(block, 'ETag').replace(/^"|"$/g, ''),
      storageClass: tag(block, 'StorageClass') || undefined,
    });
  }
  const prefixes = [...xml.matchAll(/<CommonPrefixes>([\s\S]*?)<\/CommonPrefixes>/g)].map((m) => tag(m[1], 'Prefix'));
  const next = tag(xml, 'NextContinuationToken');
  return { objects, prefixes, nextContinuation: tag(xml, 'IsTruncated') === 'true' && next ? next : undefined };
}

export class R2S3Client {
  constructor(private opts: S3Options) {}

  private async request(method: string, bucket: string, key?: string, query: Record<string, string> = {}, body: Uint8Array = new Uint8Array(), extra: Record<string, string> = {}) {
    const { url, headers } = signHeaders(this.opts, method, bucket, key, query, body, extra);
    const res = await fetch(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body, redirect: 'error' });
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!res.ok && method !== 'HEAD') {
      const code = tag(new TextDecoder().decode(buf), 'Code');
      throw new Error(`R2 S3 请求失败 HTTP ${res.status}${code ? ' · ' + code : ''}`);
    }
    if (method !== 'HEAD' && !res.ok) throw new Error(`R2 S3 HTTP ${res.status}`);
    return { status: res.status, body: buf, etag: res.headers.get('etag') ?? '' };
  }

  async list(bucket: string, prefix = '', continuation?: string) {
    const query: Record<string, string> = { 'list-type': '2', prefix, delimiter: '/', 'max-keys': '200' };
    if (continuation) query['continuation-token'] = continuation;
    const res = await this.request('GET', bucket, undefined, query);
    return parseListBucketXml(new TextDecoder().decode(res.body));
  }

  async getBytes(bucket: string, key: string): Promise<Uint8Array> {
    return (await this.request('GET', bucket, key)).body;
  }

  async putFile(bucket: string, key: string, filePath: string): Promise<string> {
    const body = fs.readFileSync(filePath);
    const res = await this.request('PUT', bucket, key, {}, body);
    return res.etag.replace(/^"|"$/g, '');
  }

  async putBytes(bucket: string, key: string, body: Uint8Array): Promise<string> {
    const res = await this.request('PUT', bucket, key, {}, body);
    return res.etag.replace(/^"|"$/g, '');
  }

  async remove(bucket: string, key: string, expectedEtag?: string): Promise<void> {
    const extra: Record<string, string> = expectedEtag ? { 'if-match': `"${expectedEtag.replace(/^"|"$/g, '')}"` } : {};
    await this.request('DELETE', bucket, key, {}, new Uint8Array(), extra);
  }

  presign(bucket: string, key: string, method: 'GET' | 'PUT' = 'GET', expires = 3600, publicUrl?: string): string {
    if (publicUrl) {
      return publicUrl.replace(/\/$/, '') + '/' + key.split('/').map(s3Escape).join('/');
    }
    return presignUrl(this.opts, method, bucket, key, expires);
  }
}
