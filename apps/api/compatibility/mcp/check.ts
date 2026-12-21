import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createGatewayMcpAdapter, type GatewayMcpEvent } from '../../src/libs/mcp/transport';
import { createFixtureMcp, FIXTURE_ENDPOINT, FIXTURE_ISSUER, FIXTURE_METADATA } from './sdk';
import { createFixtureIssuer, createMongoCompatibilityCandidate } from './issuer';

// Any forgotten boundary fails instead of contacting Firebase, MongoDB or an AI provider.
const denyNetwork = () => { throw new Error('Compatibility checks prohibit external network access'); };
net.Socket.prototype.connect = denyNetwork as typeof net.Socket.prototype.connect;
tls.connect = denyNetwork as typeof tls.connect;
globalThis.fetch = denyNetwork;

function event(overrides: Partial<GatewayMcpEvent> = {}): GatewayMcpEvent {
  return {
    path: '/mcp', httpMethod: 'POST',
    headers: { authorization: 'Bearer fixture-access-token', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), ...overrides,
  };
}

for (const mode of ['legacy', 'auto', { pin: '2026-07-28' }] as const) {
  test(`Real SDK client: ${typeof mode === 'string' ? mode : mode.pin} negotiation, list, call, input validation; fresh servers / JSON only`, async () => {
    const sdk = createFixtureMcp();
    const adapter = createGatewayMcpAdapter({ endpoint: FIXTURE_ENDPOINT, resourceMetadataUrl: FIXTURE_METADATA, enabled: true, serveAuthorized: sdk.fetch });
    const transport = new StreamableHTTPClientTransport(new URL(FIXTURE_ENDPOINT), {
      requestInit: { headers: { authorization: 'Bearer fixture-access-token' } },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const headers = Object.fromEntries(request.headers.entries());
        const result = await adapter(event({ httpMethod: request.method, headers, body: request.method === 'POST' ? await request.text() : null }));
        assert.ok(!result.headers['mcp-session-id']);
        assert.ok(!result.headers['content-type'].includes('text/event-stream'));
        return new Response(result.statusCode === 204 || result.statusCode === 202 ? null : result.body, { status: result.statusCode, headers: result.headers });
      },
    });
    const client = new Client({ name: 'offline-fixture', version: '1' }, { versionNegotiation: { mode } });
    try {
      await client.connect(transport);
      if (mode !== 'legacy') assert.equal(client.getNegotiatedProtocolVersion(), '2026-07-28');
      const tools = await client.listTools();
      assert.deepEqual(tools.tools.map(tool => tool.name), ['fixtureFeedback']);
      const result = await client.callTool({ name: 'fixtureFeedback', arguments: { topic: 'login' } });
      assert.deepEqual(result.content, [{ type: 'text', text: 'Synthetic feedback about login' }]);
      const invalid = await client.callTool({ name: 'fixtureFeedback', arguments: { topic: '' } });
      assert.equal(invalid.isError, true);
      await assert.rejects(client.callTool({ name: 'createTask', arguments: {} }), /not found/i);
      assert.ok(sdk.instances() >= 4);
    } finally { await client.close(); await sdk.close(); }
  });
}

test('Older 2025 clients negotiate their requested revision without a warm-memory session', async () => {
  const sdk = createFixtureMcp();
  const adapter = createGatewayMcpAdapter({ endpoint: FIXTURE_ENDPOINT, resourceMetadataUrl: FIXTURE_METADATA, enabled: true, serveAuthorized: sdk.fetch });
  try {
    for (const protocolVersion of ['2025-03-26', '2025-06-18']) {
      const result = await adapter(event({ body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion, capabilities: {}, clientInfo: { name: 'synthetic-legacy', version: '1' },
      } }) }));
      assert.equal(result.statusCode, 200);
      assert.equal(JSON.parse(result.body).result.protocolVersion, protocolVersion);
    }
  } finally { await sdk.close(); }
});

test('Gateway adapter denies disabled, unauthenticated, malformed, oversized and untrusted-origin requests', async () => {
  let calls = 0;
  const options = { endpoint: FIXTURE_ENDPOINT, resourceMetadataUrl: FIXTURE_METADATA, serveAuthorized: async () => { calls++; return Response.json({ ok: true }); } };
  const disabled = createGatewayMcpAdapter(options);
  assert.equal((await disabled(event())).statusCode, 404);
  const adapter = createGatewayMcpAdapter({ ...options, enabled: true });
  const cases: [Partial<GatewayMcpEvent>, number][] = [
    [{ path: '/other' }, 404], [{ httpMethod: 'GET' }, 405],
    [{ headers: { 'content-type': 'application/json' } }, 401],
    [{ headers: { ...event().headers, origin: 'https://evil.invalid' } }, 403],
    [{ headers: { ...event().headers, Authorization: 'Bearer other' } }, 400],
    [{ multiValueHeaders: { authorization: ['Bearer a', 'Bearer b'] } }, 400],
    [{ headers: { ...event().headers, 'content-type': 'text/plain' } }, 415],
    [{ body: 'not JSON' }, 400], [{ body: '%%%=', isBase64Encoded: true }, 400],
    [{ body: JSON.stringify('x'.repeat(64 * 1024)) }, 413],
  ];
  for (const [input, status] of cases) assert.equal((await adapter(event(input))).statusCode, status);
  assert.equal(calls, 0);
  assert.throws(() => createGatewayMcpAdapter({ ...options, endpoint: 'http://unsafe.invalid/mcp' }), /HTTPS/);
  const challenge = await adapter(event({ headers: {} }));
  assert.ok(challenge.headers['www-authenticate'].includes(FIXTURE_METADATA));
  const accepted = await adapter(event({ body: Buffer.from(event().body!).toString('base64'), isBase64Encoded: true }));
  assert.equal(accepted.statusCode, 200);
});

test('Gateway uses canonical URL, suppresses cookies and bounds responses/errors', async () => {
  const options = { endpoint: FIXTURE_ENDPOINT, resourceMetadataUrl: FIXTURE_METADATA, enabled: true };
  const adapter = createGatewayMcpAdapter({ ...options, serveAuthorized: async request => {
    assert.equal(request.url, FIXTURE_ENDPOINT);
    assert.equal(request.headers.get('cookie'), null);
    return Response.json({ ok: true }, { headers: { 'set-cookie': 'never-copy', 'x-debug': 'private' } });
  } });
  const result = await adapter(event({ headers: { ...event().headers, host: 'evil.invalid', 'x-forwarded-host': 'evil.invalid', cookie: 'private' } }));
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['set-cookie'], undefined);
  assert.equal(result.headers['x-debug'], undefined);
  for (const response of [Response.json({ content: 'x'.repeat(256 * 1024) }), new Response('stream', { headers: { 'content-type': 'text/event-stream' } })]) {
    const bounded = createGatewayMcpAdapter({ ...options, serveAuthorized: async () => response });
    assert.equal((await bounded(event())).statusCode, 502);
  }
  const failing = createGatewayMcpAdapter({ ...options, serveAuthorized: async () => { throw new Error('secret details'); } });
  const failure = await failing(event());
  assert.equal(failure.statusCode, 503);
  assert.ok(!failure.body.includes('secret'));
});

test('Deadline aborts in-flight work and responds without waiting for a hung dependency', async () => {
  let signal: AbortSignal | undefined;
  const adapter = createGatewayMcpAdapter({ endpoint: FIXTURE_ENDPOINT, resourceMetadataUrl: FIXTURE_METADATA, enabled: true, timeoutMs: 15,
    serveAuthorized: async request => { signal = request.signal; return new Promise<Response>(() => {}); },
  });
  assert.equal((await adapter(event())).statusCode, 504);
  assert.equal(signal?.aborted, true);
});

test('Deadline also cancels a stalled response stream', async () => {
  let cancelled = false;
  const adapter = createGatewayMcpAdapter({ endpoint: FIXTURE_ENDPOINT, resourceMetadataUrl: FIXTURE_METADATA, enabled: true, timeoutMs: 15,
    serveAuthorized: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-type': 'application/json' } }),
  });
  assert.equal((await adapter(event())).statusCode, 504);
  assert.equal(cancelled, true);
});

test('Fixture token verification rejects a token-shaped string before SDK tool dispatch', async () => {
  const sdk = createFixtureMcp();
  const adapter = createGatewayMcpAdapter({ endpoint: FIXTURE_ENDPOINT, resourceMetadataUrl: FIXTURE_METADATA, enabled: true, serveAuthorized: sdk.fetch });
  assert.equal((await adapter(event({ headers: { ...event().headers, authorization: 'Bearer unverified' } }))).statusCode, 401);
  assert.equal(sdk.instances(), 0);
  await sdk.close();
});

test('Actual OAuth library: verified Firebase UID → issuer session; no UID/email spoofing or session-JWT endpoint', async () => {
  const { auth, database } = createFixtureIssuer(async cookie => {
    if (cookie === 'fixture-second-session') return 'second-verified-uid';
    if (cookie !== 'fixture-firebase-session') throw new Error('Invalid Firebase session');
    return 'verified-firebase-uid';
  });
  const login = (body: unknown) => auth.handler(new Request(`${FIXTURE_ISSUER}/fixture-firebase-session`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://mcp.example.invalid' }, body: JSON.stringify(body),
  }));
  assert.equal((await login({ sessionCookie: 'invalid' })).status, 401);
  assert.equal((await login({ sessionCookie: 'fixture-firebase-session', uid: 'victim', email: 'victim@example.invalid' })).status, 400);
  const response = await login({ sessionCookie: 'fixture-firebase-session' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('set-auth-jwt'), null);
  const setCookie = response.headers.getSetCookie().find(value => value.includes('session_token='));
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  const session = await auth.api.getSession({ headers: new Headers({ cookie: setCookie.split(';')[0] }) });
  assert.equal(session?.user.firebaseUid, 'verified-firebase-uid');
  await login({ sessionCookie: 'fixture-firebase-session' });
  assert.equal(database.user.length, 1);
  await login({ sessionCookie: 'fixture-second-session' });
  assert.equal(database.user.length, 2);
  assert.notEqual(database.user[0].id, database.user[1].id);
  assert.equal((await auth.handler(new Request(`${FIXTURE_ISSUER}/token`))).status, 404);
  const metadataResponse = await auth.handler(new Request(`${FIXTURE_ISSUER}/.well-known/oauth-authorization-server`));
  assert.equal(metadataResponse.status, 200);
  const metadata = await metadataResponse.json() as Record<string, unknown>;
  assert.equal(metadata.issuer, FIXTURE_ISSUER);
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  assert.ok((metadata.grant_types_supported as string[]).includes('authorization_code'));
  assert.equal(metadata.registration_endpoint, undefined);
});

test('BLOCKED storage gate: patched Mongo driver ignores the documented transaction deadline', async () => {
  const { client, adapter, transactionDeadlineRecognized } = createMongoCompatibilityCandidate();
  assert.equal(transactionDeadlineRecognized, false);
  assert.equal(client.options.timeoutMS, undefined);
  assert.equal(client.options.serverSelectionTimeoutMS, 3000);
  assert.equal(typeof adapter, 'function');
  await client.close();
  console.log('Issuer storage readiness: BLOCKED. Passing reproduction tests do not approve this OAuth candidate for Lambda.');
});
