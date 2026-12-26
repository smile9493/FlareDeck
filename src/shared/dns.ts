import type { DNSDraft, DNSRecord } from './types';

export const DNS_TYPES = [
  'A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'CAA', 'SRV', 'HTTPS', 'SVCB', 'PTR',
  'CERT', 'DNSKEY', 'DS', 'LOC', 'NAPTR', 'OPENPGPKEY', 'SMIMEA', 'SSHFP', 'TLSA', 'URI',
] as const;

export const PROXIABLE_TYPES = new Set(['A', 'AAAA', 'CNAME']);
export const STRUCTURED_TYPES = new Set([
  'CAA', 'CERT', 'DNSKEY', 'DS', 'HTTPS', 'LOC', 'NAPTR', 'SMIMEA', 'SRV', 'SSHFP', 'SVCB', 'TLSA', 'URI',
]);

export function normalizeOwner(value: string, zone: string): string {
  const clean = value.trim().toLowerCase();
  const root = zone.trim().toLowerCase();
  let name = clean.endsWith('.') ? clean.slice(0, -1) : clean;
  if (name === '@') return root;
  if (name !== root && !name.endsWith('.' + root)) {
    if (clean.includes('.')) throw new Error('记录名称不属于当前域名 / Name is outside this domain');
    name += '.' + root;
  }
  const validLabel = (label: string, index: number) =>
    (index === 0 && label === '*') ||
    (label.length > 0 && label.length <= 63 && /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/.test(label));
  if (name.length > 253 || !clean || !name.split('.').every(validLabel)) {
    throw new Error('记录名称无效 / Invalid record name');
  }
  return name;
}

export function dataTemplate(type: string): Record<string, unknown> | null {
  const templates: Record<string, Record<string, unknown>> = {
    CAA: { flags: 0, tag: 'issue', value: 'letsencrypt.org' },
    CERT: { type: 0, key_tag: 0, algorithm: 0, certificate: '' },
    DNSKEY: { flags: 257, protocol: 3, algorithm: 0, public_key: '' },
    DS: { key_tag: 0, algorithm: 0, digest_type: 0, digest: '' },
    HTTPS: { priority: 1, target: '.', value: '' },
    SVCB: { priority: 1, target: '.', value: '' },
    LOC: {
      altitude: 0, lat_degrees: 0, lat_direction: 'N', lat_minutes: 0, lat_seconds: 0,
      long_degrees: 0, long_direction: 'E', long_minutes: 0, long_seconds: 0,
      precision_horz: 10000, precision_vert: 10, size: 1,
    },
    NAPTR: { order: 10, preference: 10, flags: '', service: '', regex: '', replacement: '.' },
    SMIMEA: { usage: 3, selector: 1, matching_type: 1, certificate: '' },
    TLSA: { usage: 3, selector: 1, matching_type: 1, certificate: '' },
    SRV: { priority: 0, weight: 0, port: 443, target: '' },
    SSHFP: { algorithm: 0, type: 0, fingerprint: '' },
    URI: { target: '', weight: 1 },
  };
  return templates[type] ? structuredClone(templates[type]) : null;
}

export function buildDnsPayload(draft: DNSDraft, zoneName: string): Record<string, unknown> {
  const type = draft.type.toUpperCase();
  if (!DNS_TYPES.includes(type as (typeof DNS_TYPES)[number])) {
    throw new Error('不支持此记录类型 / Unsupported record type');
  }
  const ttl = Number(draft.ttl);
  if (ttl !== 1 && (ttl < 30 || ttl > 86400 || !Number.isInteger(ttl))) {
    throw new Error('TTL 应为 1 或 30–86400 / Invalid TTL');
  }
  const payload: Record<string, unknown> = {
    type,
    name: normalizeOwner(draft.name, zoneName),
    ttl: draft.proxied && PROXIABLE_TYPES.has(type) ? 1 : ttl,
    comment: draft.comment ?? '',
    tags: String(draft.tags ?? '').split('\n').map((t) => t.trim()).filter(Boolean),
  };
  if (PROXIABLE_TYPES.has(type)) payload.proxied = Boolean(draft.proxied);
  if (STRUCTURED_TYPES.has(type)) {
    try {
      payload.data = draft.dataText.trim() ? JSON.parse(draft.dataText) : dataTemplate(type);
    } catch {
      throw new Error('结构化记录 data 不是有效的 JSON / Invalid JSON in record data');
    }
  } else {
    if (!draft.content.trim()) throw new Error('请输入记录内容 / Enter record content');
    payload.content = draft.content.trim();
  }
  if (type === 'MX' || type === 'URI') {
    const priority = Number(draft.priority);
    if (!Number.isInteger(priority) || priority < 0 || priority > 65535) {
      throw new Error('优先级应为 0–65535 / Invalid priority');
    }
    payload.priority = priority;
  }
  return payload;
}

export function draftFromRecord(record?: DNSRecord, zoneName = ''): DNSDraft {
  return {
    type: record?.type ?? 'A',
    name: record?.name ?? (zoneName ? '@' : ''),
    content: record?.content ?? '',
    ttl: record?.ttl ?? 1,
    proxied: Boolean(record?.proxied),
    priority: record?.priority ?? 10,
    comment: record?.comment ?? '',
    tags: (record?.tags ?? []).join('\n'),
    dataText: record?.data ? JSON.stringify(record.data, null, 2) : JSON.stringify(dataTemplate('CAA'), null, 2),
  };
}

function splitBindLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    if (/\s/.test(ch) && !quoted) {
      if (cur) { out.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function serializeBind(zoneName: string, records: DNSRecord[]): string {
  const origin = zoneName.endsWith('.') ? zoneName : zoneName + '.';
  const lines = ['; Exported by FlareDeck', `$ORIGIN ${origin}`, '$TTL 300'];
  const short = (name: string) => (name.toLowerCase() === zoneName.toLowerCase() ? '@' : name.replace(new RegExp('\\.' + zoneName.replace(/\./g, '\\.') + '$', 'i'), ''));
  for (const r of records) {
    if (r.type === 'SOA') continue;
    const ttl = r.ttl === 1 ? 300 : r.ttl;
    const owner = short(r.name);
    const esc = (s: string) => '"' + s.replace(/"/g, '\\"') + '"';
    if (STRUCTURED_TYPES.has(r.type) && r.data) {
      lines.push(`; ${r.type} structured record exported as comment: ${JSON.stringify(r.data)}`);
      continue;
    }
    let rhs = r.content ?? '';
    if (r.type === 'TXT') rhs = esc(rhs);
    if (r.type === 'MX' || r.type === 'URI') rhs = `${r.priority ?? 0} ${rhs}`;
    lines.push(`${owner}\t${ttl}\tIN\t${r.type}\t${rhs}${r.proxied ? ' ; proxied' : ''}`);
  }
  return lines.join('\n') + '\n';
}

export function parseBind(zoneName: string, text: string): { drafts: DNSDraft[]; skipped: string[] } {
  const skipped: string[] = [];
  const drafts: DNSDraft[] = [];
  const logical: string[] = [];
  let buf = '';
  let depth = 0;
  let inQuote = false;
  for (const rawLine of text.split(/\r?\n/)) {
    let line = '';
    for (let i = 0; i < rawLine.length; i++) {
      const ch = rawLine[i];
      if (ch === ';' && !inQuote) break;
      if (ch === '"') inQuote = !inQuote;
      if (!inQuote && ch === '(') { depth++; continue; }
      if (!inQuote && ch === ')') { depth = Math.max(0, depth - 1); continue; }
      line += ch;
    }
    buf += (buf ? ' ' : '') + line.trim();
    if (depth === 0) { if (buf.trim()) logical.push(buf.trim()); buf = ''; }
  }
  for (const entry of logical) {
    const t = splitBindLine(entry);
    if (!t.length || t[0].startsWith('$')) continue;
    const inIndex = t.findIndex((v) => v.toUpperCase() === 'IN');
    const typeIdx = inIndex >= 0 ? inIndex + 1 : t.findIndex((v) => DNS_TYPES.includes(v.toUpperCase() as (typeof DNS_TYPES)[number]));
    if (typeIdx < 0) { skipped.push(entry.slice(0, 80)); continue; }
    const type = t[typeIdx].toUpperCase();
    if (type === 'SOA' || !DNS_TYPES.includes(type as (typeof DNS_TYPES)[number])) { skipped.push(`${type}: ${t[0]}`); continue; }
    const ttlField = t.slice(0, typeIdx).find((v) => /^\d+$/.test(v));
    const owner = t.length >= 4 && inIndex === 2 ? t[0] : (t[0] === '@' || inIndex === 1 || typeIdx >= 1 ? t[0] : '@');
    const content = t.slice(typeIdx + 1).join(' ');
    const priority = type === 'MX' || type === 'URI' ? Number(content.split(' ')[0]) || 0 : 0;
    const body = type === 'MX' ? content.split(' ').slice(1).join(' ') : content;
    drafts.push({
      ...draftFromRecord(undefined, zoneName),
      type,
      name: owner,
      content: body.replace(/^"(.*)"$/, '$1'),
      ttl: ttlField ? Number(ttlField) : 300,
      priority,
      proxied: /;\s*proxied/.test(entry),
    });
  }
  return { drafts, skipped };
}
