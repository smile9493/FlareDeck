import { describe, expect, it } from 'vitest';
import { buildDnsPayload, normalizeOwner, parseBind, serializeBind } from '../src/shared/dns';
import { scheduleBody, tokenDraftPayload, trafficBody, validateAccountInput } from '../src/shared/tokenRules';
import type { DNSRecord, TokenDraftInput } from '../src/shared/types';

describe('DNS rules', () => {
  it('normalizes owner names inside the zone', () => {
    expect(normalizeOwner('@', 'Example.com')).toBe('example.com');
    expect(normalizeOwner('Blog', 'example.com')).toBe('blog.example.com');
    expect(normalizeOwner('a.example.com.', 'example.com')).toBe('a.example.com');
    expect(() => normalizeOwner('outside.other.com', 'example.com')).toThrow();
    expect(() => normalizeOwner('bad..label', 'example.com')).toThrow();
  });

  it('builds payloads with proxied TTL=1 and structured data', () => {
    const p = buildDnsPayload({ type: 'A', name: '@', content: '1.2.3.4', ttl: 300, proxied: true, priority: 0, comment: 'hi', tags: 'a\nb', dataText: '' }, 'example.com');
    expect(p.ttl).toBe(1);
    expect(p.proxied).toBe(true);
    expect(p.tags).toEqual(['a', 'b']);
    const caa = buildDnsPayload({ type: 'CAA', name: '@', content: '', dataText: '{"flags":0,"tag":"issue","value":"letsencrypt.org"}', ttl: 300, proxied: false, priority: 0, comment: '', tags: '' }, 'example.com');
    expect(caa.data).toMatchObject({ tag: 'issue' });
    expect(() => buildDnsPayload({ type: 'A', name: '@', content: '1.2.3.4', ttl: 10, proxied: false, priority: 0, comment: '', tags: '', dataText: '' }, 'example.com')).toThrow();
  });

  it('round-trips common BIND records and reports skipped types', () => {
    const bind = `$ORIGIN example.com.\n$TTL 300\n@ IN A 192.0.2.1\nmail 600 IN MX 10 mail.example.com.\ntxt IN TXT "hello world"\nsoa IN SOA ns1.example.com admin.example.com ( 1 2h 1h 1w 1h )\n`;
    const parsed = parseBind('example.com', bind);
    expect(parsed.drafts.length).toBe(3);
    expect(parsed.skipped.some((s) => s.includes('SOA'))).toBe(true);
    const mx = parsed.drafts.find((d) => d.type === 'MX')!;
    expect(mx.priority).toBe(10);
    expect(mx.content).toBe('mail.example.com.');
    const out = serializeBind('example.com', parsed.drafts.map((d) => ({ ...d, id: '1' }) as unknown as DNSRecord));
    expect(out).toContain('IN\tA\t192.0.2.1');
    expect(out).toContain('IN\tMX\t10 mail.example.com.');
  });
});

describe('Token, cron and traffic rules', () => {
  const groups = [{ id: 'g1', selectable: true, scopes: ['com.cloudflare.api.account', 'com.cloudflare.api.account.zone'] }];

  it('builds scoped token policies and validates CIDR', () => {
    const draft: TokenDraftInput = {
      name: 'ci-token',
      policies: [{ id: 'p1', scope: 'com.cloudflare.api.account', target: 'selected', resources: ['a'.repeat(32)], permissions: ['g1'], deny: false }],
      includeIPs: '1.2.3.0/24', excludeIPs: '',
    };
    const body = tokenDraftPayload(draft, 'a'.repeat(32), groups, 'account') as any;
    expect(body.policies[0].resources).toEqual({ ['com.cloudflare.api.account.' + 'a'.repeat(32)]: '*' });
    expect(body.condition['request.ip'].in).toEqual(['1.2.3.0/24']);

    expect(() => tokenDraftPayload({ ...draft, includeIPs: '999.0.0.0/8' }, 'a'.repeat(32), groups, 'account')).toThrow();
    expect(() => tokenDraftPayload({ ...draft, policies: [] }, 'a'.repeat(32), groups, 'account')).toThrow();
  });

  it('validates cron and worker traffic split bodies', () => {
    expect(scheduleBody(['0 4 * * *'])).toEqual([{ cron: '0 4 * * *' }]);
    expect(() => scheduleBody(['bad cron'])).toThrow();
    const id1 = '11111111-1111-4111-8111-111111111111';
    const id2 = '22222222-2222-4222-8222-222222222222';
    const t = trafficBody(id1, id2, 25) as any;
    expect(t.versions).toEqual([{ version_id: id1, percentage: 25 }, { version_id: id2, percentage: 75 }]);
    expect(() => trafficBody(id1, id1, 25)).toThrow();
  });

  it('validates account input with existing secret preservation', () => {
    const base = { label: 'Main', accountID: 'b'.repeat(32), tokens: [{ id: 't1', label: '', secret: '', writes: false, isDefault: true, allFeatures: true, products: [] }] };
    expect(() => validateAccountInput(base)).toThrow();
    expect(() => validateAccountInput(base, (id) => id === 't1')).not.toThrow();
  });
});
