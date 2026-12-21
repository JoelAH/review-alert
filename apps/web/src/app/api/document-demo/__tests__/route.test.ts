/** @jest-environment node */
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('firebase-admin', () => ({ auth: jest.fn() }));
jest.mock('@/lib/firebase/admin.config', () => ({ initAdminApp: jest.fn() }));
const verify = jest.fn(), verifyToken = jest.fn(), create = jest.fn(), setCookie = jest.fn();
const app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
let original: NodeJS.ProcessEnv;
const request = (body: unknown, origin = 'http://localhost:8000') => new NextRequest('http://localhost:8000/api/document-demo', {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
beforeEach(() => {
  original = { ...process.env }; Object.assign(process.env, { NODE_ENV: 'development', DOCUMENT_DEMO_BROWSER_ENABLED: 'true', AI_OWNER_UIDS: 'owner', DOCUMENT_DEMO_BRIDGE_KEY: 'b'.repeat(64) });
  verify.mockReset().mockResolvedValue({ uid: 'owner' });
  verifyToken.mockReset().mockResolvedValue({ uid: 'owner', auth_time: Math.floor(Date.now() / 1000) });
  create.mockReset().mockResolvedValue('demo-session'); setCookie.mockReset();
  (cookies as jest.Mock).mockReturnValue({ get: () => ({ value: 'session-cookie' }), set: setCookie });
  (auth as jest.Mock).mockReturnValue({ verifySessionCookie: verify, verifyIdToken: verifyToken, createSessionCookie: create });
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ database: 'appalert_test', appId: app, tenantId: 'c'.repeat(24), uid: 'must-strip' })));
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });
it('is unavailable outside an explicitly enabled development process', async () => {
  process.env.DOCUMENT_DEMO_BROWSER_ENABLED = 'false'; expect((await POST(request({ action: 'setup' }))).status).toBe(404);
  process.env.DOCUMENT_DEMO_BROWSER_ENABLED = 'true'; Object.defineProperty(process.env, 'NODE_ENV', { value: 'production', configurable: true, writable: true });
  expect((await POST(request({ action: 'setup' }))).status).toBe(404); expect(global.fetch).not.toHaveBeenCalled();
});
it('rejects foreign origins, oversized requests and invalid action/tenant/provider overrides', async () => {
  expect((await POST(request({ action: 'setup' }, 'https://evil.example'))).status).toBe(403);
  for (const body of [{ action: 'embed' }, { action: 'setup', tenantId: app }, { action: 'extract', documentId: 'bad' }, { action: 'setup', x: 'x'.repeat(17000) }]) expect((await POST(request(body))).status).toBeGreaterThanOrEqual(400);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('uses only verified server credentials and a fixed loopback backend, stripping extra fields', async () => {
  const response = await POST(request({ action: 'setup' })); expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ appId: app, prepared: true });
  expect(verify).toHaveBeenCalledWith('session-cookie', true);
  expect((global.fetch as jest.Mock).mock.calls[0]).toEqual(['http://127.0.0.1:4319/demo', expect.objectContaining({ redirect: 'error',
    headers: expect.objectContaining({ authorization: 'Bearer session-cookie', 'x-demo-key': 'b'.repeat(64), origin: 'http://localhost:8000' }) })]);
});
it('denies revoked sessions, missing cookies and foreign owners before contacting the backend', async () => {
  verify.mockRejectedValueOnce(new Error('revoked')); expect((await POST(request({ action: 'setup' }))).status).toBe(401);
  verify.mockResolvedValueOnce({ uid: 'foreign' }); expect((await POST(request({ action: 'setup' }))).status).toBe(403);
  (cookies as jest.Mock).mockReturnValue({ get: () => undefined }); expect((await POST(request({ action: 'setup' }))).status).toBe(401);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('creates a separate short-lived HttpOnly local cookie from fresh verified Firebase login, without backend writes', async () => {
  expect((await POST(request({ action: 'login', idToken: 'synthetic-token' }))).status).toBe(200);
  expect(verifyToken).toHaveBeenCalledWith('synthetic-token', true);
  expect(create).toHaveBeenCalledWith('synthetic-token', { expiresIn: 3600000 });
  expect(setCookie).toHaveBeenCalledWith('app_review_document_demo', 'demo-session', expect.objectContaining({ httpOnly: true,
    sameSite: 'strict', path: '/api/document-demo', maxAge: 3600 }));
  expect(global.fetch).not.toHaveBeenCalled();
});
it('rejects old or unauthorized login before creating a session', async () => {
  verifyToken.mockResolvedValueOnce({ uid: 'owner', auth_time: Date.now() / 1000 - 1000 });
  expect((await POST(request({ action: 'login', idToken: 'synthetic-token' }))).status).toBe(403);
  verifyToken.mockResolvedValueOnce({ uid: 'foreign', auth_time: Date.now() / 1000 });
  expect((await POST(request({ action: 'login', idToken: 'synthetic-token' }))).status).toBe(403);
  expect(create).not.toHaveBeenCalled();
});
it('validates extraction scope/counters and strips raw upstream data', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ documentId: id, chunked: 1, failed: 0, text: 'do-not-export' })));
  expect(await (await POST(request({ action: 'extract', documentId: id }))).json()).toEqual({ documentId: id, chunked: 1, failed: 0 });
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ documentId: id, chunked: 2, failed: 0 })));
  expect((await POST(request({ action: 'extract', documentId: id }))).status).toBe(503);
});
it('refuses untrusted S3 grants and redirects without returning them to the browser', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ appId: app, documentId: id, upload: { url: 'https://evil.example' } })));
  expect((await POST(request({ action: 'upload' }))).status).toBe(503);
  (global.fetch as jest.Mock).mockResolvedValue(new Response('', { status: 302 }));
  expect((await POST(request({ action: 'setup' }))).status).toBe(503);
});
it('exposes only validated waiting/success cleanup results and rejects unconfirmed deletion', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ cleaned: false, documentId: id, waitingUntil: '2026-11-13T12:00:00Z', key: 'must-strip' })));
  expect(await (await POST(request({ action: 'cleanup', documentId: id }))).json()).toEqual({ cleaned: false, waitingUntil: '2026-11-13T12:00:00Z' });
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ cleaned: true, documentId: id, identityRemoved: true, spendingRecordsRetained: true })));
  expect(await (await POST(request({ action: 'cleanup', documentId: id }))).json()).toEqual({ cleaned: true });
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ cleaned: true, documentId: id })));
  expect((await POST(request({ action: 'cleanup', documentId: id }))).status).toBe(503);
});
