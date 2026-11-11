# Feature 06D — Search reviews from the dashboard

## What this step adds

A **Search reviews** tab at `/dashboard/search`, visible to explicitly enabled pilot accounts. Choose an app, describe what you want to find, optionally select a rating or exact app version, then submit.

The screen shows up to six original reviews, available source links/identifiers, and clear loading, empty, session, permission, quota, and unavailable states. It explains that similarity results are a sample, not exact complaint counts. It does not generate an AI answer.

No searches run while typing, changing filters, or loading the page. Editing the question/filters clears old results. Changing account/app context or unmounting cancels the browser request and discards late responses. Cancellation cannot undo a model call already started in Lambda; it may still incur cost. There are no automatic retries.

## How the pieces connect

```mermaid
flowchart LR
    UI[Dashboard search form] -->|Same-origin POST with session cookie| Proxy[Next.js server proxy]
    Proxy -->|Verified session and private gateway key| API[Existing AWS API / search Lambda]
    API -->|Budgeted question embedding| Embeddings[Existing embedding adapter]
    API --> Retrieval[06B scoped retrieval]
    Retrieval --> Atlas[MongoDB Atlas Vector Search]
    Retrieval --> Originals[Current original reviews]
    API -->|Limited review evidence| Proxy
    Proxy -->|Validated fields and safe references| UI
```

Next.js handles the screen, session check, request/response validation, and forwarding. Embedding calls, tenant/app authorization, usage accounting, rate limiting, vector retrieval, and current-source checks stay in Lambda. No new package, hosting service, vector database, or web AI SDK was added.

## Code worth learning

### 1. The browser submits to its own application

In `apps/web/src/components/dashboard/SemanticReviewSearch.tsx`:

```ts
const response = await fetch('/api/reviews/search', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: query.trim(), appIds: [appId], filters }),
  // The implementation also supplies cancellation and disables caching.
});
```

This is a shortened excerpt showing the request shape; the component builds `filters` from the selected rating/version. The browser sends internal app IDs and a question. It does not send a tenant ID, select a model, provide vectors, or hold a backend key. The HttpOnly session cookie is sent by the browser; client JavaScript does not need to read it.

### 2. The server adds private credentials

In `apps/web/src/app/api/reviews/search/route.ts`:

```ts
const session = cookies().get(CONSTANTS.sessionCookieName)?.value;
const uid = (await auth().verifySessionCookie(session, true)).uid;
```

The full handler checks for a missing session before verification, requires the request Origin to match the application's request URL origin, and requires web rollout eligibility. After validation, it forwards:

```ts
headers: {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${session}`,
  'x-api-key': process.env.BACKEND_API_KEY,
}
```

These headers are constructed server-side. Caller-supplied Authorization/API-key headers are ignored. Lambda verifies the session independently and checks every requested app before paid work. The web proxy does not perform review analysis or vector operations. This follows the existing [Next.js 14 Route Handler and cookie APIs](https://nextjs.org/docs/14/app/building-your-application/routing/route-handlers).

### 3. Review text stays text

```tsx
<Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
  {review.text}
</Typography>
```

React escapes the review text. It is not rendered as HTML or interpreted as instructions. External links must use HTTPS and a recognized store host; unsafe/missing links are omitted. Internal references use the original review ID. “Open feed” uses the existing feed highlight parameter; a review outside the currently loaded feed page may require further navigation. A dedicated review detail deep link is outside this slice.

## Request/response boundaries

`apps/web/src/lib/search/contract.ts` contains browser-safe TypeScript types and small runtime validators. The web endpoint supports the UI's query, app IDs, rating, and exact-version fields. Backend date/category filters remain available to backend callers but are not exposed by this UI/proxy yet. Backend Zod validation remains authoritative.

The proxy bounds request JSON to 8 KiB and upstream JSON to 512 KiB, validates returned app IDs and at most six distinct reviews, and forwards an explicit field allowlist. It removes unexpected fields, vectors, scores, and cache internals. It does not forward raw upstream errors or arbitrary response headers. Errors and responses are marked `no-store`.

The upstream URL comes only from server configuration. HTTPS is required except for localhost in development. Redirects are disabled so session/key headers cannot be redirected elsewhere. The proxy uses a 29-second upstream timeout; the browser uses 33 seconds. `maxDuration=35` is a hosting configuration request, not a guarantee that the current hosting plan allows it. Verify the actual provider limit and reverse-proxy origin behavior before enabling.

## Configuration and rollout

`apps/web/.env.example` documents the additional server-side settings to merge into the existing web environment:

```dotenv
AI_SEMANTIC_SEARCH_ENABLED=false
AI_OWNER_UIDS=
REVIEW_API_URL=
BACKEND_API_KEY=
```

Keep all four server-only: never add `NEXT_PUBLIC_` to these names. Keep the existing Firebase service-account configuration for the same project as the API. The web and Lambda are separate deployments, so the pilot flag/allowlist must be configured in both environments. Enabling only the web cannot enable the disabled backend.

The tab is hidden and direct page/proxy access is unavailable unless the verified account is enabled. Existing Feed, Quests, Progress, and Command Center tabs keep their routes. No plan/subscription entitlement rules were added; access is explicitly limited by the owner pilot allowlist.

Actual Atlas readiness, index creation, compatible ready review evidence, and staged end-to-end checks remain prerequisites. This step did not enable either flag, deploy anything, call a model, create an index, or contact a live database. There is no claim of real retrieval quality yet.

Rollback: disable the web flag to hide the tab/deny the proxy, and disable the API flag to stop query embeddings. Cached browser results are component memory only; returning to the page does not restore a prior search. No data migration is required.

## Verification

- **43 new tests pass:** 29 proxy tests and 14 component tests, covering same-origin/session/pilot controls, credential isolation, strict inputs, safe links/text, out-of-scope responses, bounded bodies, loading, empty/error states, duplicate submissions, late-result rejection, and an accessibility scan.
- **Existing focused regression baseline passes:** 217 API and 107 web tests. Together with the new tests, these checks cover 367 tests. This is not the full web suite.
- **Production web build passes**, including compilation, lint/type checking for application code, static generation, and the new dynamic page/API route. Build service credentials were placeholders. The existing Google Font initially failed in the network-restricted sandbox; the approved network-enabled retry passed. Existing warnings remain.
- The private backend-key build marker is absent from generated browser JavaScript.
- Standalone web `tsc --noEmit` reports **170 diagnostics in existing test files**, none in the new/changed files. That command is not reported as passing. These unrelated test typing issues were not changed here.
- No live browser-to-Lambda-to-Atlas validation occurred; UI/proxy tests use fake HTTP/service boundaries.

## Next learning step

**06E — retrieval evaluation harness and a decision on hybrid exact-keyword retrieval.** Build repeatable cases and measure real Atlas retrieval once explicitly configured. Keep evaluation/keyword work separate from document RAG rather than marking all of Feature 06 complete now.
