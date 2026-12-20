import { parseDocumentList, parseDocumentSearch, parseProcessingRequest, parseUploadGrant, parseUploadRequest, hexChecksum } from '../contract';
const app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111', set = '22222222-2222-4222-8222-222222222222';
const input = { appId: app, filename: 'faq.md', contentType: 'text/markdown', sizeBytes: 5, sha256: '0'.repeat(64) };
const bucket = { name: 'test-private-bucket', region: 'us-east-1', owner: '123456789012' };
const grant = () => ({ documentId: id, appId: app, state: 'pending_upload', uploadExpiresAt: new Date(Date.now() + 290000).toISOString(),
  upload: { method: 'PUT', sizeBytes: 5, url: `https://${bucket.name}.s3.us-east-1.amazonaws.com/uploads/${'1'.repeat(24)}/${app}/${id}/source?X-Amz-Expires=300`,
    headers: { 'Content-Type': input.contentType, 'If-None-Match': '*', 'x-amz-checksum-sha256': hexChecksum(input.sha256),
      'x-amz-server-side-encryption': 'AES256', 'x-amz-expected-bucket-owner': bucket.owner } } });
it('accepts a bounded scoped grant and rejects exfiltration hosts, wrong keys, owners and headers', () => {
  expect(parseUploadGrant(grant(), input, bucket)).not.toBeNull();
  for (const mutate of [
    (g: any) => { g.upload.url = 'https://evil.example/upload'; },
    (g: any) => { g.upload.url = g.upload.url.replace(bucket.name, 'another-private-bucket'); },
    (g: any) => { g.upload.url = g.upload.url.replace('/uploads/', '/documents/'); },
    (g: any) => { g.upload.url = g.upload.url.replace('Expires=300', 'Expires=3600'); },
    (g: any) => { g.upload.headers.Authorization = 'Bearer credential'; },
    (g: any) => { g.upload.headers['x-amz-expected-bucket-owner'] = '111111111111'; },
    (g: any) => { g.upload.headers['x-amz-checksum-sha256'] = 'wrong'; },
    (g: any) => { g.uploadExpiresAt = new Date(0).toISOString(); },
  ]) { const g = grant(); mutate(g); expect(parseUploadGrant(g, input, bucket)).toBeNull(); }
});
it('rejects oversized/spoofed file metadata and caller-controlled processing identities', () => {
  expect(parseUploadRequest(input)).toEqual(input);
  expect(parseUploadRequest({ ...input, filename: 'faq.pdf' })).toBeNull();
  expect(parseUploadRequest({ ...input, sizeBytes: 5 * 1024 * 1024 + 1 })).toBeNull();
  expect(parseUploadRequest({ ...input, tenantId: 'foreign' })).toBeNull();
  expect(parseProcessingRequest({ requestId: id, expectedVersion: 0, operation: 'reindex' })?.allowPaidEmbeddingCalls).toBe(false);
  expect(parseProcessingRequest({ requestId: id, expectedVersion: 0, operation: 'reindex', model: 'foreign' })).toBeNull();
});
it('strips unneeded fields and rejects foreign app/document references or oversized evidence', () => {
  const hit = { documentId: id, appId: app, filename: 'FAQ.md', text: '<script>bad()</script>', vector: [1],
    source: { documentId: id, revision: 1, chunkSetId: set, chunkOrdinal: 0, heading: 'FAQ', url: 'javascript:bad()' } };
  const parsed = parseDocumentSearch({ chunks: [hit], mode: 'semantic', complete: false }, [app]);
  expect(parsed?.chunks[0].text).toBe(hit.text); expect(JSON.stringify(parsed)).not.toMatch(/javascript:|vector/);
  expect(parseDocumentSearch({ chunks: [{ ...hit, appId: 'b'.repeat(24) }], mode: 'semantic', complete: false }, [app])).toBeNull();
  expect(parseDocumentSearch({ chunks: [{ ...hit, text: 'x'.repeat(2001) }], mode: 'semantic', complete: false }, [app])).toBeNull();
  expect(parseDocumentSearch({ chunks: [hit, hit], mode: 'semantic', complete: false }, [app])).toBeNull();
  expect(parseDocumentList({ documents: [{ documentId: id, appId: 'b'.repeat(24) }] }, app)).toBeNull();
});
