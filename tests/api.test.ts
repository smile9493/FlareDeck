import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareClient } from '../src/main/api';
import { DeckError } from '../src/shared/client';

const fetchMock = vi.fn();

vi.mock('undici', () => ({
  fetch: (...args: unknown[]) => fetchMock(...args),
  ProxyAgent: class { constructor(public url: string) {} },
}));

function reply(status: number, body: unknown, contentType = 'application/json') {
  return {
    status,
    statusText: String(status),
    headers: { get: () => contentType },
    arrayBuffer: async () => new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)).buffer,
  };
}

describe('CloudflareClient transport guards', () => {
  beforeEach(() => { fetchMock.mockReset(); });

  it('blocks non-GET requests on read-only tokens except analytics GraphQL', async () => {
    const client = new CloudflareClient({ accountID: 'a'.repeat(32), secret: 'super-secret-token-value-123456', allowWrites: false });
    await expect(client.json('POST', '/zones/xxx/dns_records', {})).rejects.toMatchObject({ status: undefined });
    await expect(client.request('DELETE', '/zones/xxx')).rejects.toThrow(DeckError);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(reply(200, { data: { viewer: {} } }));
    await client.request('POST', '/graphql', { body: { query: '{ viewer { ... on User { id } } }' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects path traversal and cross-origin escapes', async () => {
    const client = new CloudflareClient({ accountID: 'a'.repeat(32), secret: 'super-secret-token-value-123456', allowWrites: true });
    await expect(client.request('GET', '//evil.example.com/client/v4/zones')).rejects.toThrow();
    await expect(client.request('GET', '/zones/../../user/tokens')).rejects.toThrow();
    await expect(client.request('GET', '/zones%2e%2e/user')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('injects account.id for zones and unwraps result envelope', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, result: [{ id: 'z1', name: 'example.com' }] }));
    const client = new CloudflareClient({ accountID: 'a'.repeat(32), secret: 'super-secret-token-value-123456', allowWrites: false });
    const zones = await client.json('GET', '/zones', undefined, { per_page: '50' });
    expect(zones).toEqual([{ id: 'z1', name: 'example.com' }]);
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toContain('account.id=' + 'a'.repeat(32));
    expect(calledUrl).toContain('per_page=50');
  });

  it('redacts secrets in API error messages and maps HTTP statuses', async () => {
    const secret = 'my-ultra-secret-api-token-abcdef';
    fetchMock.mockResolvedValueOnce(reply(400, { success: false, errors: [{ code: 6003, message: 'Invalid token ' + secret }] }));
    const client = new CloudflareClient({ accountID: 'a'.repeat(32), secret, allowWrites: false });
    await expect(client.request('GET', '/user')).rejects.toSatisfy((e: any) => e.message.includes('•••') && !e.message.includes(secret));

    fetchMock.mockResolvedValueOnce(reply(403, { success: false, errors: [{ code: 9109, message: 'Forbidden' }] }));
    await expect(client.request('GET', '/user')).rejects.toMatchObject({ status: 403 });
  });

  it('verifies user tokens with fallback to account token verify endpoint', async () => {
    fetchMock.mockResolvedValueOnce(reply(404, { success: false, errors: [{ code: 10405, message: 'Not found' }] }))
      .mockResolvedValueOnce(reply(200, { success: true, result: { id: 'tok-1', status: 'active' } }));
    const client = new CloudflareClient({ accountID: 'b'.repeat(32), secret: 'valid-secret-1234567890', allowWrites: true });
    const res = await client.verify();
    expect(res).toEqual({ tokenId: 'tok-1', status: 'active' });
    expect(String(fetchMock.mock.calls[1][0])).toContain('/accounts/' + 'b'.repeat(32) + '/tokens/verify');
  });
});
