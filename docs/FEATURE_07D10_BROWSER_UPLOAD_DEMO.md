# Feature 07D10 — Browser login, sample upload and extraction

## What this step adds

A development-only `/document-demo` page now has an explicit, AI-free flow:

1. Sign in through Firebase, or use an existing authorized local session.
2. Prepare the synthetic app in `appalert_test`.
3. Upload the fixed 102-byte Markdown sample directly to the existing private S3 bucket.
4. Complete upload verification, then explicitly extract the text into chunks.
5. Refresh status manually or cancel the sample.

This flow is implemented and tested locally with mocked network boundaries. **The local servers were not launched, no real login/upload/database write was performed, and no AI credits were used.** No new hosting service, bucket, deployment or dependency was added.

## Why a separate demo login?

Inspection found that the normal `/api/login` route also writes user records and login-streak data. The demo route instead verifies a fresh Firebase ID token and creates a separate, one-hour HttpOnly cookie. It does not call the normal login route or write app data during login. Existing production login behavior is unchanged.

The cookie is restricted to `/api/document-demo`, uses SameSite Strict, and is HTTP-only for the explicitly enforced `http://localhost:8000` development origin. This route is unavailable outside development or when its flag is off. The backend independently verifies the session again. Only configured owner UIDs can prepare or use demo data.

No copying cookies into chat/files is needed for this browser flow. The older session-file preparation CLI remains optional.

## Architecture

```mermaid
flowchart LR
  B[Local browser demo] -->|JSON + HttpOnly session| N[Thin Next.js demo bridge]
  N -->|Verified session + private local key| A[Loopback backend :4319]
  A --> F[Existing Firebase session verifier]
  A --> M[appalert_test synthetic app and document]
  A --> U[Existing upload verification services]
  B -->|Presigned create-only PUT, no app cookies| S[Existing private S3 bucket]
  U --> S
  A --> E[Existing bounded extraction worker]
  E --> M
```

Next.js forwards bounded JSON and validates responses and the S3 grant. File bytes go straight from the browser to S3. Parsing, checksum verification, sealing, authorization and chunk persistence remain in the backend.

## Code worth understanding

Backend: `apps/api/src/evaluation/document-demo-browser.ts`.

The setup server binds only `127.0.0.1:4319`. It accepts a single fixed route and exact host/origin, requires a private bridge key, independently verifies the Firebase session, and serializes operations. It rejects oversized bodies and raw caller tenant/app overrides. The app scope is derived from the authenticated synthetic identity.

The server refuses to run with provider keys or active AI flags:

```ts
// Policy rejects nonempty OPENAI_API_KEY / LANGSMITH_API_KEY
// and requires all AI processing flags to equal 'false'.
assertBrowserPolicy();
```

There is no embedding, search, arbitrary worker, scheduler or external-HTTP tool endpoint. The only file offered is the fixed sample. An existing draft, including a cancelled one, prevents another upload attempt for that synthetic app. The single-process operation lock plus fixed listening port prevents overlapping requests in this local flow; it is not a general distributed ingestion lock.

The existing extractor gained an internal optional scope:

```ts
await processDocumentExtractions(deadline, undefined, undefined, {
  tenantId, appId, documentId,
});
```

That adds exact document/tenant/app filters **alongside** the existing allowlisted-owner checks. Ordinary scheduled extraction keeps its original selection when the optional scope is absent. The demo never invokes the general scheduler.

Frontend files:

- `apps/web/src/lib/documents/demo-bridge.ts`: fresh-login verification, local cookie, fixed loopback destination, session checks, input/output bounds and response allowlists.
- `apps/web/src/app/api/document-demo/route.ts`: thin POST route.
- `apps/web/src/app/document-demo/page.tsx`: default-off local page outside the database-backed dashboard layout.
- `apps/web/src/components/documents/DocumentDemo.tsx`: explicit buttons, no polling or automatic uploads/retries.
- `apps/web/src/lib/documents/demo-sample.ts`: public synthetic content matching the backend sample.

The S3 request omits app credentials, refuses redirects and uses the existing validated upload-grant contract. Uploaded content must pass the existing SHA-256/type/size checks. Extraction additionally requires the exact sample source hash before processing.

## Local launch requirements

The new backend command is:

```sh
npm run documents:demo-browser -- --serve
```

It requires a dedicated process, `NODE_ENV=development`, explicit `appalert_test` staging URI and storage allocation, the dedicated dev bucket, exact localhost origin, explicit fixture approval, owner allowlist and `DOCUMENT_DEMO_BROWSER_ENABLED=true`. Both local server processes need the same random 32-byte hex `DOCUMENT_DEMO_BRIDGE_KEY`, kept server-only. Upload/extraction are enabled only in the setup backend process; all AI/review/cleanup/recovery/trace flags must be false and provider keys empty. Real `.env` files were not changed or enabled here.

The web process needs the demo flag, bridge key, existing Firebase configuration and expected private bucket/region/owner. The demo page and its dedicated login/bridge do not connect the web process to MongoDB. Do not use unrelated dashboard/login routes as part of this isolated flow or repoint customer-facing deployed functions.

This code has not yet been exercised with a real browser, login, S3 grant or Atlas connection. The existing bucket's approved localhost CORS and private safeguards are reused; actual browser acceptance is still a live-test gate.

## Limits and next step

`chunked` means extraction completed. It does not mean embedded or searchable. The AI-bearing 07D8 runtime remains separate and is not mounted on this setup server.

Cancellation revokes use through the existing service. **It does not immediately delete the S3 objects or MongoDB derivatives.** Background cleanup is disabled so unrelated test data is not touched. The UI explains that storage cleanup is separate. Implement and verify exact-scope cleanup before live fixture preparation, and keep the existing review evaluator's fixture-only checks intact.

Verification: nine new API tests cover policy, scope, fixed sample, duplicate draft refusal, targeted extraction, HTTP key/origin and body bounds. Eleven new web tests cover login/session/origin/action guards, response validation, no initial work/polling, explicit extraction and avoiding the normal login route. The complete API suite and focused existing document UI/proxy/client regressions pass. API and production web source typechecks pass; the existing full-web legacy test typing issue is not claimed fixed.

Next: exact-scope cleanup and a coordinated local launch, then the real AI-free browser upload/extraction check. The paid two-attempt demo remains a separate reviewed run.

## Live follow-up: verified 2026-11-12

The owner completed the real browser upload/extraction flow after fixing local session completion. Independent scoped Atlas reads confirm the source checksum, one saved chunk with exactly the sample text and Login issue heading, and no extraction error. Zero document vectors and demo AI runs were present; AI keys stayed disabled. This supersedes the initial implementation-only status above for setup/upload/extraction. Semantic search, paid execution and cleanup are still separate gates. The sample is retained for the bounded embedding/search demo. See [verification record](benchmarks/FEATURE_07D12_LOCAL_LAUNCH.json).
