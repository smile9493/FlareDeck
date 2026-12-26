import { describe, expect, it } from 'vitest';
import { parseListBucketXml, presignUrl, signHeaders } from '../src/main/s3';

describe('R2 S3 SigV4 and XML helpers', () => {
  const opts = { endpoint: 'https://acc123.r2.cloudflarestorage.com', accessKey: 'dummy-access-key-for-test', secretKey: 'dummy-secret-key-for-test' };
  const now = new Date('2025-01-02T03:04:05Z');

  it('signs deterministic SigV4 headers with canonical URI and headers', () => {
    const a = signHeaders(opts, 'PUT', 'my-bucket', 'dir/中文 file.txt', {}, new TextEncoder().encode('hello'), { 'content-type': 'text/plain' }, now);
    const b = signHeaders(opts, 'PUT', 'my-bucket', 'dir/中文 file.txt', {}, new TextEncoder().encode('hello'), { 'content-type': 'text/plain' }, now);
    expect(a.headers.authorization).toBe(b.headers.authorization);
    expect(a.headers.authorization).toContain('Credential=dummy-access-key-for-test/20250102/auto/s3/aws4_request');
    expect(a.headers.authorization).toContain('SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date');
    expect(a.url).toContain('/my-bucket/dir/%E4%B8%AD%E6%96%87%20file.txt');
    expect(a.headers['content-type']).toBe('text/plain');
  });

  it('generates presigned GET URLs with expiry bounds', () => {
    const u = presignUrl(opts, 'GET', 'bkt', 'a b.png', 999999, now);
    expect(u).toContain('X-Amz-Expires=604800');
    expect(u).toContain('X-Amz-Signature=');
    expect(u).toContain('a%20b.png?');
  });

  it('parses ListBucketResult XML with entities, folders and continuation token', () => {
    const xml = `<?xml version="1.0"?><ListBucketResult>
      <IsTruncated>true</IsTruncated><NextContinuationToken>tok123</NextContinuationToken>
      <Contents><Key>folder/a&amp;b.txt</Key><Size>1024</Size><LastModified>2025-01-01T00:00:00Z</LastModified><ETag>"abc123"</ETag></Contents>
      <CommonPrefixes><Prefix>folder/sub/</Prefix></CommonPrefixes>
    </ListBucketResult>`;
    const parsed = parseListBucketXml(xml);
    expect(parsed.objects[0]).toMatchObject({ key: 'folder/a&b.txt', size: 1024, etag: 'abc123' });
    expect(parsed.prefixes).toEqual(['folder/sub/']);
    expect(parsed.nextContinuation).toBe('tok123');
  });
});
