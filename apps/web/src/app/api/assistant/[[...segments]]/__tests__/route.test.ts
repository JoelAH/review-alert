/** @jest-environment node */
import { NextRequest } from 'next/server';
import { POST, GET } from '../route';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('firebase-admin', () => ({ auth: jest.fn() }));
jest.mock('@/lib/firebase/admin.config', () => ({ initAdminApp: jest.fn() }));
const verify = jest.fn(), app = 'a'.repeat(24), runId = 'b'.repeat(64);
let original: NodeJS.ProcessEnv;
const input = { requestId: '11111111-1111-4111-8111-111111111111', appIds: [app], question: 'Login?', mode: 'investigate', includeDocuments: false };
const request = (body = input, origin = 'https://app.example') => new NextRequest('https://app.example/api/assistant/runs', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
beforeEach(() => {
  original = { ...process.env }; Object.assign(process.env, { AI_ASSISTANT_ENABLED: 'true', AI_OWNER_UIDS: 'owner', REVIEW_API_URL: 'https://backend.example/dev', BACKEND_API_KEY: 'private-key' });
  verify.mockReset().mockResolvedValue({ uid: 'owner' }); (auth as jest.Mock).mockReturnValue({ verifySessionCookie: verify });
  (cookies as jest.Mock).mockReturnValue({ get: () => ({ value: 'private-session' }) });
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ runId, status: 'queued', actorUid: 'strip' }), { status: 202 }));
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });
it('submits metadata only to the fixed backend with verified server credentials', async () => {
  const result = await POST(request(), { params: { segments: ['runs'] } }); expect(result.status).toBe(202);
  expect(await result.json()).toEqual({ runId, status: 'queued' });
  expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toBe('https://backend.example/dev/assistant/runs');
  expect((global.fetch as jest.Mock).mock.calls[0][1].headers).toMatchObject({ authorization: 'Bearer private-session', 'x-api-key': 'private-key' });
});
it('rejects foreign origins, tenant overrides and arbitrary routes before backend access', async () => {
  expect((await POST(request(input, 'https://evil.example'), { params: { segments: ['runs'] } })).status).toBe(403);
  expect((await POST(request({ ...input, tenantId: 'bad' } as any), { params: { segments: ['runs'] } })).status).toBe(400);
  expect((await GET(new NextRequest('https://app.example/api/assistant/bad'), { params: { segments: ['bad'] } })).status).toBe(404);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('requires an authenticated enabled owner and strips raw upstream errors', async () => {
  verify.mockRejectedValueOnce(new Error('revoked'));
  expect((await POST(request(), { params: { segments: ['runs'] } })).status).toBe(401);
  process.env.AI_ASSISTANT_ENABLED = 'false'; expect((await POST(request(), { params: { segments: ['runs'] } })).status).toBe(503);
  expect(global.fetch).not.toHaveBeenCalled();
});
