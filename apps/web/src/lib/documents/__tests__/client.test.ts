/** @jest-environment node */
import { uploadDocument, processDocument } from '../client';
import { hexChecksum } from '../contract';
const app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const sha = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
const url = `https://test-private-bucket.s3.us-east-1.amazonaws.com/uploads/${'1'.repeat(24)}/${app}/${id}/source?X-Amz-Expires=300`;
beforeEach(() => { global.fetch = jest.fn(); });
const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
it('hashes locally, sends bytes directly to S3 without app credentials, then completes through the proxy', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce(json({ documentId: id, appId: app, state: 'pending_upload', uploadExpiresAt: new Date(Date.now() + 290000).toISOString(),
    upload: { method: 'PUT', url, sizeBytes: 5, headers: { 'Content-Type': 'text/markdown', 'If-None-Match': '*',
      'x-amz-checksum-sha256': hexChecksum(sha), 'x-amz-server-side-encryption': 'AES256', 'x-amz-expected-bucket-owner': '123456789012' } } }))
    .mockResolvedValueOnce(new Response('', { status: 200 })).mockResolvedValueOnce(json({ documentId: id, state: 'uploaded_unverified' }));
  const file = new File(['hello'], 'faq.md');
  await uploadDocument(app, file, new AbortController().signal);
  const calls = (global.fetch as jest.Mock).mock.calls;
  expect(JSON.parse(calls[0][1].body)).toMatchObject({ sha256: sha, sizeBytes: 5 });
  expect(calls[1][0]).toBe(url); expect(calls[1][1]).toMatchObject({ method: 'PUT', body: file, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
  expect(calls[1][1].headers).not.toHaveProperty('Authorization'); expect(calls[1][1].headers).not.toHaveProperty('x-api-key');
  expect(calls[2][0]).toBe(`/api/documents/${id}/complete`);
});
it('never automatically retries an uncertain control request or changes its paid permission', async () => {
  (global.fetch as jest.Mock).mockRejectedValue(new Error('network failure'));
  const input = { requestId: id, expectedVersion: 0, operation: 'resume-embeddings' as const, allowPaidEmbeddingCalls: false };
  await expect(processDocument(id, input, new AbortController().signal)).rejects.toThrow();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual(input);
});
it('rejects oversized files before hashing or requesting a grant', async () => {
  await expect(uploadDocument(app, new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.pdf'), new AbortController().signal)).rejects.toThrow('5 MiB');
  expect(global.fetch).not.toHaveBeenCalled();
});
