/** @jest-environment node */
import { NextRequest } from 'next/server';
import { GET, POST, DELETE } from '../route';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
import { hexChecksum } from '@/lib/documents/contract';
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('firebase-admin', () => ({ auth: jest.fn() }));
jest.mock('@/lib/firebase/admin.config', () => ({ initAdminApp: jest.fn() }));
const app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const verify = jest.fn(); let original: NodeJS.ProcessEnv;
const doc = { documentId: id, appId: app, filename: 'faq.md', contentType: 'text/markdown', sizeBytes: 5, state: 'chunked',
  createdAt: '2026-11-11T00:00:00Z', processingVersion: 0, hasPublishedEmbeddings: true, embeddingStatus: 'embedded', vector: [1] };
const req = (method: string, body?: unknown, path = '', origin = 'https://app.example') => new NextRequest(`https://app.example/api/documents${path}`, {
  method, headers: { origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }), authorization: 'Bearer attacker', 'x-api-key': 'attacker' },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
});
const ctx = (segments: string[] = []) => ({ params: { segments } });
beforeEach(() => {
  original = { ...process.env }; process.env.DOCUMENTS_UI_ENABLED = 'true'; process.env.AI_OWNER_UIDS = 'owner';
  process.env.DOCUMENT_UPLOADS_ENABLED = 'true'; process.env.DOCUMENT_RECOVERY_ENABLED = 'true'; process.env.AI_DOCUMENT_SEARCH_ENABLED = 'true';
  process.env.REVIEW_API_URL = 'https://backend.example/dev'; process.env.BACKEND_API_KEY = 'private-key';
  (cookies as jest.Mock).mockReturnValue({ get: () => ({ value: 'session-cookie' }) });
  verify.mockReset().mockResolvedValue({ uid: 'owner' }); (auth as jest.Mock).mockReturnValue({ verifySessionCookie: verify });
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ documents: [doc] })));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });
it('forwards only server session/key to the fixed backend and strips unneeded response fields', async () => {
  const response = await GET(req('GET', undefined, `?appId=${app}`), ctx());
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
  expect(verify).toHaveBeenCalledWith('session-cookie', true);
  const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
  expect(String(url)).toBe(`https://backend.example/dev/documents?appId=${app}`);
  expect(options).toMatchObject({ headers: { Authorization: 'Bearer session-cookie', 'x-api-key': 'private-key' }, redirect: 'error', cache: 'no-store' });
  expect(JSON.stringify(await response.json())).not.toMatch(/vector|session-cookie|private-key/);
});
it('requires exact mutation origin, verified session and owner pilot eligibility', async () => {
  expect((await POST(req('POST', {}, '', 'https://evil.example'), ctx())).status).toBe(403);
  expect(verify).not.toHaveBeenCalled();
  verify.mockRejectedValueOnce(new Error('revoked credential')); expect((await GET(req('GET', undefined, `?appId=${app}`), ctx())).status).toBe(401);
  process.env.DOCUMENTS_UI_ENABLED = 'false'; expect((await GET(req('GET', undefined, `?appId=${app}`), ctx())).status).toBe(503);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('allows owned listing and removal with uploads disabled while gating other actions', async () => {
  process.env.DOCUMENT_UPLOADS_ENABLED = 'false';
  expect((await GET(req('GET', undefined, `?appId=${app}`), ctx())).status).toBe(200);
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ documentId: id, state: 'cancel_requested' })));
  expect((await DELETE(req('DELETE', undefined, `/${id}`), ctx([id]))).status).toBe(200);
  expect((await POST(req('POST', {}, `/${id}/complete`), ctx([id, 'complete']))).status).toBe(503);
});
it('preserves explicit/default cost permission and rejects injected processing fields before forwarding', async () => {
  const body = { requestId: id, expectedVersion: 0, operation: 'reindex' };
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ documentId: id, requestId: id, processingVersion: 1, state: 'chunked', embeddingStatus: 'pending', embeddingCacheOnly: true })));
  expect((await POST(req('POST', body), ctx([id, 'process']))).status).toBe(200);
  expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).allowPaidEmbeddingCalls).toBe(false);
  (global.fetch as jest.Mock).mockClear();
  expect((await POST(req('POST', { ...body, tenantId: 'foreign' }), ctx([id, 'process']))).status).toBe(400);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('rejects unknown paths, invalid app scope, arbitrary query/body and backend credentials in URLs', async () => {
  expect((await GET(req('GET', undefined, '?appId=bad'), ctx())).status).toBe(400);
  expect((await GET(req('GET', undefined, `?appId=${app}&tenantId=foreign`), ctx())).status).toBe(400);
  expect((await POST(req('POST', {}, ''), ctx(['arbitrary-http-tool']))).status).toBe(404);
  process.env.REVIEW_API_URL = 'https://credential@backend.example/dev';
  expect((await GET(req('GET', undefined, `?appId=${app}`), ctx())).status).toBe(503);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('rejects foreign upstream documents and sanitizes errors without forwarding bodies or headers', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce(new Response(JSON.stringify({ documents: [{ ...doc, appId: 'b'.repeat(24) }] })));
  expect((await GET(req('GET', undefined, `?appId=${app}`), ctx())).status).toBe(503);
  (global.fetch as jest.Mock).mockResolvedValueOnce(new Response('credentials and private prompt', { status: 429 }));
  const response = await GET(req('GET', undefined, `?appId=${app}`), ctx());
  expect(response.status).toBe(429); expect(response.headers.get('retry-after')).toBe('60'); expect(await response.text()).not.toContain('credentials');
});
it('validates the exact configured S3 destination before returning an upload grant', async () => {
  process.env.DOCUMENT_BUCKET_NAME = 'test-private-bucket'; process.env.DOCUMENT_BUCKET_REGION = 'us-east-1'; process.env.DOCUMENT_BUCKET_OWNER = '123456789012';
  const input = { appId: app, filename: 'faq.md', contentType: 'text/markdown', sizeBytes: 5, sha256: '0'.repeat(64) };
  const grant = { documentId: id, appId: app, state: 'pending_upload', uploadExpiresAt: new Date(Date.now() + 290000).toISOString(),
    upload: { method: 'PUT', sizeBytes: 5, url: `https://test-private-bucket.s3.us-east-1.amazonaws.com/uploads/${'1'.repeat(24)}/${app}/${id}/source?X-Amz-Expires=300`,
      headers: { 'Content-Type': input.contentType, 'If-None-Match': '*', 'x-amz-checksum-sha256': hexChecksum(input.sha256),
        'x-amz-server-side-encryption': 'AES256', 'x-amz-expected-bucket-owner': '123456789012' } } };
  (global.fetch as jest.Mock).mockResolvedValueOnce(new Response(JSON.stringify(grant)));
  expect((await POST(req('POST', input), ctx())).status).toBe(200);
  (global.fetch as jest.Mock).mockResolvedValueOnce(new Response(JSON.stringify({ ...grant, upload: { ...grant.upload, url: 'https://evil.example/file' } })));
  expect((await POST(req('POST', input), ctx())).status).toBe(503);
});
it('forwards search only to the fixed document search endpoint and respects action flags', async () => {
  const body = { appIds: [app], query: 'Login issues' };
  (global.fetch as jest.Mock).mockResolvedValueOnce(new Response(JSON.stringify({ chunks: [], mode: 'semantic', complete: false })));
  expect((await POST(req('POST', body), ctx(['search']))).status).toBe(200);
  expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toBe('https://backend.example/dev/search-documents');
  process.env.AI_DOCUMENT_SEARCH_ENABLED = 'false';
  expect((await POST(req('POST', body), ctx(['search']))).status).toBe(503);
});
it('bounds metadata bodies and allows origin-less same-origin metadata GETs without weakening mutations', async () => {
  const get = req('GET', undefined, `?appId=${app}`); get.headers.delete('origin');
  expect((await GET(get, ctx())).status).toBe(200);
  (global.fetch as jest.Mock).mockClear();
  expect((await POST(req('POST', { filename: 'x'.repeat(8193) }), ctx())).status).toBe(400);
  const mutation = req('POST', {}); mutation.headers.delete('origin');
  expect((await POST(mutation, ctx())).status).toBe(403);
  expect(global.fetch).not.toHaveBeenCalled();
});
