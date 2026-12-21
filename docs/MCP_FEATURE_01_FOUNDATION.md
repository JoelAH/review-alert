# MCP Feature 01 — Historical compatibility investigation

The following is the original spike report. The implementation now uses a separate OAuth library. See [current status](MCP_ROLLOUT.md).

The MCP transport and a Firebase-to-issuer identity bridge work in isolated tests. **The complete Feature 01 gate is blocked on OAuth storage compatibility.** Nothing is deployed, no customer data was accessed, no AI calls were made, and no paid service was added.

## What this feature means

MCP is a standard way for an agent to discover and call an application's tools. The MCP SDK is a software library, not an AI model or a paid hosted service.

For example, an agent can discover a future `searchReviews` tool, send its arguments, and receive review evidence. That future tool is not implemented in this step. Here, the only tool returns a fixed, synthetic sentence.

There are two separate questions:

1. Can the agent speak MCP to our Lambda-style HTTP boundary?
2. Can our application safely identify and authorize the customer behind that agent?

The first has offline evidence. For the second, the existing login identity can be bridged into the candidate library, but the candidate's durable storage is not ready for our Lambda budget.

## Files and responsibilities

| File | What it does |
| --- | --- |
| `apps/api/src/libs/mcp/transport.ts` | Converts existing API Gateway REST/v1-style events into web Requests and bounded JSON responses. Disabled by default. Not registered in Serverless. |
| `apps/api/compatibility/mcp/sdk.ts` | Uses the real MCP SDK to register one synthetic tool and serve modern/legacy requests. Literal fixture credentials are test data, not production authentication. |
| `apps/api/compatibility/mcp/issuer.ts` | Uses the real Better Auth library and an in-memory store to prove verified UID → issuer session. Also constructs the real Mongo adapter/driver offline to reproduce the timeout blocker. |
| `apps/api/compatibility/mcp/check.ts` | Offline protocol clients, boundary/security checks and identity tests. Outgoing network connections are prohibited. |
| `apps/api/compatibility/mcp/tsconfig.json` | Type-checks the ESM-aware compatibility fixtures without converting the existing API project to ESM. |
| `apps/api/scripts/check-mcp-compatibility.cjs` | Builds a Node 22/CommonJS artifact, runs Node's built-in tests and removes the temporary artifact. Does not load `.env`. |

All new third-party packages are pinned **development dependencies** of `apps/api`: MCP server/client 2.6.0; Better Auth, OAuth Provider and Mongo adapter 1.7.31; MongoDB driver 7.10.1. They are candidates under investigation, not added to live handlers. Existing API authentication, search policies and owner allowlists remain intact.

## Code worth understanding

### 1. Register a tool with the actual SDK

```ts
server.registerTool('fixtureFeedback', {
  inputSchema: z.object({ topic: z.string().min(1).max(80) }).strict(),
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}, async ({ topic }) => ({
  content: [{ type: 'text', text: `Synthetic feedback about ${topic}` }],
}));
```

The schema specifies acceptable arguments. The SDK advertises the tool and handles MCP messages. The callback performs the operation. `readOnlyHint` describes the tool; it is not authorization. Future real tools must still enforce selected-app ownership on the server.

### 2. Bound the HTTP request

```ts
const request = new Request(endpoint.href, {
  method: 'POST', headers, body: bytes, signal: controller.signal,
});
const response = await options.serveAuthorized(request);
```

The configured endpoint determines the URL. An attacker cannot change it with `Host` or forwarding headers. The adapter limits request size to 64 KiB, response size to 256 KiB, and work to at most 20 seconds. It rejects untrusted browser origins, ambiguous headers and malformed JSON. It cancels stalled response reading on timeout and suppresses internal errors/cookies.

`serveAuthorized` is a required boundary for future delegated-token/grant verification. A bearer-shaped string alone is insufficient. The fixture accepts only a deliberately synthetic token, and the real application exposes no route to it.

Aborting a Request signals cooperative work to stop; it cannot forcibly terminate arbitrary database operations. That distinction is why the Mongo timeout blocker matters.

### 3. Bind identity to verified UID

```ts
uid = await verifyFirebaseSession(ctx.body.sessionCookie);
const session = await ctx.context.internalAdapter.createSession(user.id);
await setSessionCookie(ctx, { session, user: fullUser });
```

The fixture injects a fake Firebase verifier, then uses real Better Auth session creation and cookie reading. Tests show repeated sign-ins with the same verified UID reuse the same issuer user; different verified UIDs remain separate. A request cannot choose another UID or email.

This is a feasibility proof, not the production login bridge. A real bridge still needs revoked-session verification using Firebase, existing-account eligibility checks, CSRF/origin protections, race-safe identity creation and durable storage. Agents must receive delegated OAuth credentials, never the browser's Firebase or issuer session cookie.

## Compatibility findings

### MCP transport: passed offline

- Real SDK clients list/call the synthetic tool through the Gateway adapter.
- Legacy negotiation uses 2025-11-25; separate initialization fixtures cover 2025-03-26 and 2025-06-18.
- Automatic negotiation is asserted to select 2026-07-28. A pinned 2026-07-28 client also succeeds, so an unnoticed fallback cannot make the test pass.
- Each exchange creates a fresh SDK server; no warm-memory protocol session is required.
- Modern requests need `mcp-method`/`mcp-name` headers preserved alongside the protocol-version header.
- The convenience handler's `responseMode: 'json'` only controls modern traffic. Legacy traffic uses the SDK's documented `isLegacyRequest` composition seam and `WebStandardStreamableHTTPServerTransport` with `enableJsonResponse: true`.
- No streaming subscriptions, progress streams or event extension are exposed. Real tools must return bounded results within the request budget.

These are SDK interoperability checks, **not proof of a real Claude cloud connection**. Claude consent, token exchange, client registration, refresh and revocation remain later live gates.

### Packaging: viable approach found; deployment archive still pending

A fully flattened esbuild 0.21 bundle failed at Zod initialization; flattening the memory adapter also produced an initialization failure. Keeping package exports intact with `packages: 'external'` allowed the generated CommonJS artifact to run under Node 22.23.4, including Better Auth's ESM packages.

This proves local source bundling and native package imports, not a self-contained Lambda ZIP. Deployment wiring must explicitly include the required package dependency closure and smoke-test the unpacked ZIP. Do not reuse the existing Lambda bundle configuration without that check. No existing Serverless configuration was changed.

### Identity bridge: passed as a synthetic feasibility test

The real library can create/read issuer sessions from a server-verified identity. Test cookies are Secure/HttpOnly. Browser-session JWT issuance at `/token` is disabled, and `set-auth-jwt` is absent. OAuth discovery advertises S256 PKCE and authorization-code support.

The fixture disables dynamic and unauthenticated client registration. The provider exposes configurable registration/resource/consent APIs, but this step does not prove any real Claude registration mode or full OAuth token lifecycle. Those remain required before release. See the [provider's supported capabilities](https://better-auth.com/docs/plugins/oauth-provider).

### OAuth Mongo storage: blocked

The original driver selected for the spike was replaced after audit reported advisories. Patched driver **7.10.1** passes the high/critical audit gate, but its `timeoutMS` option is a no-op.

Better Auth's Mongo adapter calls the driver's `session.withTransaction(...)`. Its documentation recommends lowering the client's `timeoutMS` to bound the default 120-second transaction retry window. With the patched driver, that does not establish a bounded transaction deadline. Our existing request Lambdas are 28 seconds and the MCP HTTP budget is 20 seconds.

The test deliberately reproduces the ignored setting and labels the issuer storage gate **BLOCKED**. A green test run means the observed behavior is reproduced; it does not approve the candidate. The dependency's deprecation warning is expected in this probe. See [MongoDB's timeout documentation](https://mongodb.github.io/node-mongodb-native/7.10/interfaces/MongoClientOptions.html#timeoutMS) and [Better Auth's Mongo guidance](https://better-auth.com/docs/adapters/mongo).

Do not downgrade to the vulnerable driver, disable necessary transaction guarantees, or assume an HTTP timeout cancels storage mutations. The Better Auth candidate is stopped here; no production issuer is implemented.

## Recommended next investigation

Run a focused replacement-issuer compatibility spike using **oidc-provider** with the existing MongoDB/Firebase infrastructure. It is an established OAuth/OIDC implementation with configurable account lookup, storage and user interactions; the checked upstream manifest identifies MIT-licensed 9.16.2. This is an alternative to investigate, not a claim of verified compatibility. See the [upstream API and persistence documentation](https://github.com/panva/node-oidc-provider/blob/main/docs/README.md).

The spike must prove Node 22 packaging, Firebase identity binding, MCP resource binding, client-registration behavior, and a Mongo adapter that satisfies the library's consume/revoke semantics with bounded operations and concurrency tests. Do not copy a demonstration Mongo adapter into production or invent OAuth token logic. Confirm operation cancellation/deadlines and unique-index readiness on the actual isolated M0 database before enabling routes. If that alternative cannot meet the same requirements, return with the concrete constraint before changing hosting or authentication.

No alternative issuer packages or infrastructure have been installed. Feature 02's selected-app authorization design remains valid, but the complete Feature 01 issuer gate must be resolved first.

## Verification and remaining gates

Run with Node 22:

```sh
npm run check:mcp
npm run test:api -- --silent
node node_modules/typescript/bin/tsc -p apps/api/tsconfig.json --noEmit
```

The dedicated Node test process exercises native CommonJS/ESM package loading outside Jest's transformer. Existing application regression checks continue to use Jest.

Recorded results: 11 compatibility tests pass, including the explicit storage-blocker reproduction; 617 existing backend tests pass; API and compatibility TypeScript checks pass. The final full dependency audit reports zero high/critical findings and 38 moderate findings; this is not a claim that the whole repository has no security issues.

Still unverified: live M0 transactions/atomicity and index readiness; durable grants/token lifecycle; real Firebase bridge; deployable dependency archive; real Claude connection. No new database or customer record was needed for these offline tests.

Rollback is limited to removing the isolated modules, scripts, development dependencies and related lock entries. No customer-data migration or production rollback is required.
