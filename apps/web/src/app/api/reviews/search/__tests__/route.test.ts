/** @jest-environment node */
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';

jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('firebase-admin', () => ({ auth: jest.fn() }));
jest.mock('@/lib/firebase/admin.config', () => ({ initAdminApp: jest.fn() }));
const app = '507f1f77bcf86cd799439012', reviewId = '507f1f77bcf86cd799439013';
const payload = { query: 'Freezes after login', appIds: [app] };
const hit = { reviewId, appId: app, text: 'The login screen freezes.', rating: 1, date: '2026-11-10T10:00:00Z',
  source: { store: 'GooglePlay', reviewId: 'source-id', url: 'https://play.google.com/store/apps/details?id=example' } };
const result = () => ({ reviews: [hit], mode: 'semantic', complete: false, embeddingCacheHit: false });
const req = (body: unknown = payload, headers: Record<string, string> = {}) => new NextRequest('https://app.example/api/reviews/search', {
  method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
let original: NodeJS.ProcessEnv;
const verify = jest.fn();
beforeEach(() => {
  original = { ...process.env };
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'true'; process.env.AI_OWNER_UIDS = 'verified-owner';
  process.env.REVIEW_API_URL = 'https://backend.example/dev'; process.env.BACKEND_API_KEY = 'private-gateway-key';
  (cookies as jest.Mock).mockReturnValue({ get: () => ({ value: 'verified-session-cookie' }) });
  verify.mockReset().mockResolvedValue({ uid: 'verified-owner' }); (auth as jest.Mock).mockReturnValue({ verifySessionCookie: verify });
  global.fetch = jest.fn().mockImplementation(async () => new Response(JSON.stringify(result()), { status: 200 }));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });

it('forwards only validated input and server-held credentials to the fixed backend endpoint, without redirects or caching', async () => {
  const response = await POST(req(payload, { authorization: 'Bearer attacker', 'x-api-key': 'attacker-key' }));
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
  expect(verify).toHaveBeenCalledWith('verified-session-cookie', true);
  const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe('https://backend.example/dev/search-reviews');
  expect(options).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { Authorization: 'Bearer verified-session-cookie', 'x-api-key': 'private-gateway-key' } });
  expect(options.signal).toBeInstanceOf(AbortSignal);
  expect(JSON.parse(options.body)).toEqual(payload);
  const returned = await response.json();
  expect(returned.reviews[0]).toMatchObject({ reviewId, text: hit.text });
  expect(JSON.stringify(returned)).not.toMatch(/private-gateway-key|verified-session-cookie|embeddingCacheHit/);
});
it.each(['https://evil.example', '', 'null'])('rejects absent or foreign origins before auth or forwarding: %s', async origin => {
  expect((await POST(req(payload, { origin }))).status).toBe(403);
  expect(verify).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
});
it('rejects missing and revoked sessions before forwarding', async () => {
  (cookies as jest.Mock).mockReturnValueOnce({ get: () => undefined });
  expect((await POST(req())).status).toBe(401);
  verify.mockRejectedValue(new Error('sensitive auth failure'));
  expect((await POST(req())).status).toBe(401); expect(global.fetch).not.toHaveBeenCalled();
});
it('keeps the proxy unavailable without both web rollout and owner eligibility', async () => {
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'false';
  expect((await POST(req())).status).toBe(503);
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'true'; process.env.AI_OWNER_UIDS = 'someone-else';
  expect((await POST(req())).status).toBe(503); expect(global.fetch).not.toHaveBeenCalled();
});
it.each([
  { ...payload, tenantId: 'foreign' }, { ...payload, uid: 'attacker' }, { ...payload, queryVector: [1] },
  { ...payload, appIds: [app, app.toUpperCase()] }, { ...payload, appIds: ['bad-id'] },
  { ...payload, filters: { rating: { $ne: 0 } } }, { ...payload, filters: { appVersion: '' } },
  { ...payload, filters: { arbitrary: 'field' } }, { ...payload, query: ' ' },
])('rejects invalid input and scope injection without forwarding: %j', async body => {
  expect((await POST(req(body))).status).toBe(400); expect(global.fetch).not.toHaveBeenCalled();
});
it('rejects malformed/oversized JSON and non-JSON content before forwarding', async () => {
  expect((await POST(req('private bad JSON'))).status).toBe(400);
  expect((await POST(req(' '.repeat(8193)))).status).toBe(400);
  expect((await POST(req(payload, { 'content-type': 'text/plain' }))).status).toBe(400);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('strips unneeded upstream fields and unsafe external links', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ ...result(), credentials: 'do-not-forward',
    reviews: [{ ...hit, vector: [1], name: 'private-name', source: { ...hit.source, url: 'javascript:alert(1)' } }],
  })));
  const response = await POST(req());
  expect(response.status).toBe(200);
  const data = await response.json(); expect(data.reviews[0].source.url).toBeUndefined();
  expect(JSON.stringify(data)).not.toMatch(/do-not-forward|private-name|javascript:|vector/);
});
it.each([
  { ...result(), reviews: [{ ...hit, appId: '507f1f77bcf86cd799439099' }] },
  { ...result(), reviews: Array(7).fill(hit) }, { ...result(), reviews: [hit, hit] },
  { ...result(), reviews: [{ ...hit, date: 'invalid-date' }] },
])('rejects malformed or out-of-scope upstream results', async body => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify(body)));
  const response = await POST(req()); expect(response.status).toBe(503);
  expect(await response.text()).not.toContain(hit.text);
});
it.each([400, 401, 403, 413, 429, 500, 502])('sanitizes upstream errors with status %s and never relays raw bodies', async status => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('private prompt and credentials', { status }));
  const response = await POST(req()); expect(response.status).toBe(status >= 500 ? 503 : status);
  expect(await response.text()).not.toContain('private');
  if (status === 429) expect(response.headers.get('retry-after')).toBe('60');
});
it('fails closed on bad configuration and network failures without paid retries or sensitive logs', async () => {
  process.env.REVIEW_API_URL = 'http://insecure.example/dev';
  expect((await POST(req())).status).toBe(503); expect(global.fetch).not.toHaveBeenCalled();
  process.env.REVIEW_API_URL = 'https://backend.example/dev';
  (global.fetch as jest.Mock).mockRejectedValue(new Error('private API key'));
  expect((await POST(req())).status).toBe(503); expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('private API key');
});
