# MCP account access for AppReviewQuest

Let an AppReviewQuest customer connect Claude, select their own apps, and investigate reviews and product documents through read-only MCP tools. Include semantic search with usage limits. Deliver Claude first; add verified ChatGPT support next using the same backend.

Implementation was expanded to all features. See [the current rollout guide](MCP_ROLLOUT.md) for code, local results and pending live client checks. The design below records the original plan.

## Agreed scope and boundaries

- Existing account holders can read/search feedback, retrieve relevant product document passages, and obtain exact stored-review statistics.
- A connection can access only apps the customer selects and currently owns. New apps require updated consent. The backend checks this on every tool call.
- Claude is the first verified client. ChatGPT is the next delivery; its distribution and testing requirements do not delay the Claude release.
- Semantic search is included, with existing embeddings, caching and account/tenant/global AI budgets. Claude supplies its own answer generation; MCP does not invoke the internal AppReviewQuest investigator agent.
- Retain TypeScript, Firebase login, MongoDB and the existing Lambda/API infrastructure. Keep substantive backend processing outside Next.js and avoid new paid hosted services.
- Implement one feature at a time, explaining what changed and showing how it was verified before moving to the next.
- No task creation/update, response publishing, document upload/deletion, app management, arbitrary database queries or general HTTP tools are exposed through this MCP release.

## Customer experience proposed for approval

1. The customer adds AppReviewQuest's remote connection in Claude.
2. AppReviewQuest asks them to sign in through the existing Firebase login if needed.
3. They select apps they own and approve read-only access. The screen explains that review/document excerpts will be sent to the selected agent service.
4. They ask, “Which reviews mention login problems in version 2.4?” Claude calls tools and receives evidence with source references.
5. They can see, narrow or revoke the connection in AppReviewQuest. Adding apps requires new consent; narrowing access takes effect on subsequent calls.

Example: a customer selects App A but not App B. Even if Claude supplies App B's ID, the request is denied. Another customer's App C is also denied. This applies to app names, review details, document passages, citations, counts and cached retrieval results.

```mermaid
flowchart TD
    C[Customer connects Claude] --> L[Existing AppReviewQuest login]
    L --> G[Choose owned apps and approve read access]
    G --> A[Claude receives delegated access]
    A --> M[MCP tool request]
    M --> V[Verify token, active grant and current app ownership]
    V -->|Allowed| R[Return bounded evidence or exact statistics]
    V -->|Denied or revoked| X[Return safe denial]
```

## Confirmed current architecture and reuse

| Existing source | Reuse and necessary boundary |
| --- | --- |
| `apps/api/serverless.ts` | Existing Serverless v3 deployment and Node 22 Lambda runtime. Add isolated MCP/authorization routes with explicit permissions. Do not publish them before authentication is complete. |
| `apps/api/src/libs/security/auth.ts` | Current backend verifies Firebase session cookies. Retain this for existing callers; external clients receive separate delegated credentials. |
| `apps/web/src/lib/services/middleware.ts`, `apps/web/src/app/api/login/route.ts` | Existing account login/session context. Harden the known session/origin issues on the new authorization path before exposing consent. |
| `apps/api/src/libs/models/user.ts`, `review.ts`, `knowledge-document.ts` | Current user/embedded-app ownership, reviews and document evidence. No migration to a new primary database. |
| `apps/api/src/libs/search/search-reviews.ts`, `retrieve-reviews.ts` | Semantic review search and live source validation. Existing feature flags/owner restrictions need an explicit MCP authorization policy. |
| `apps/api/src/libs/search/search-documents.ts`, `retrieve-documents.ts` | Document passage search with source/revision checks. Documents must already have published embeddings. |
| `apps/api/src/libs/search/query-embedding.ts` | Query preparation, bounded vector cache, shared ten-searches-per-minute counter and usage reservations. Its `assertAIOwner` check is another pilot gate that must be handled deliberately. |
| `apps/api/src/libs/ai/config.ts`, `usage.ts`, `observability.ts` | Global/customer/user budgets, safe spending reservations and metadata tracing. Preserve fail-closed behavior. |
| `apps/api/src/libs/assistant/statistics.ts` | Reusable aggregation design for exact counts/trends. Extract the domain operation from the assistant-only access check. |
| `apps/api/src/libs/assistant/tools.ts` | Useful examples of typed tools, but do not expose this factory: it includes drafts and assistant-specific access policy outside the agreed MCP scope. |
| `apps/web/src/components/dashboard/DashboardShell.tsx` | Place connection management in the existing dashboard shell. |

Production vector-index/data readiness, the hosting provider's actual configuration, current AWS free-allowance eligibility and real client interoperability are not established by reading source. They remain verification gates, not assumed working features.

## Target design proposed for approval

```mermaid
flowchart TD
    E[Claude first / ChatGPT next] -->|HTTPS MCP and delegated token| API[Existing API Gateway]
    API --> MCP[Dedicated MCP Lambda]
    MCP --> AUTH[Verify credential and grant]
    AUTH --> DB[(Existing MongoDB: grants, usage and audits)]
    AUTH --> OWN[Current ownership and selected-app check]
    OWN --> READ[Shared read services]
    READ --> REV[(Reviews and document metadata)]
    READ --> VEC[Atlas Vector Search]
    READ --> EMB[Existing query embedding adapter]
    EMB --> MODEL[Existing embedding provider, within budgets]
    E -->|Customer authorization| UI[Next.js login and consent UI]
    UI --> FB[Existing Firebase login]
    UI --> ISS[OAuth issuer on existing backend]
    ISS --> DB
```

### Transport and authentication

Use a remote HTTPS MCP endpoint and per-user OAuth authorization. Keep the existing API Gateway secret server-side; external agents must not need or receive `BACKEND_API_KEY` or Firebase browser cookies. The dedicated MCP route uses delegated-token authentication rather than the existing private-route API-key requirement; existing private APIs retain their protection.

Prefer bounded JSON request/response handling so Lambda does not need a long-lived connection or warm-memory session. The current SDK documents stateless legacy-client compatibility, but Feature 01 must establish documented Claude compatibility and prove discovery/protocol behavior, SDK packaging and the Gateway adapter with isolated test clients. The real Claude end-to-end exchange is verified in Feature 07. Do not hand-code a substitute protocol or rely on warm Lambda state for grants, codes or refresh tokens.

Use an established OAuth implementation rather than inventing token issuance. **Candidate:** Better Auth's OAuth Provider and Mongo adapter. Firebase remains the customer sign-in mechanism; a verified server-side bridge must bind that identity to issuer sessions. Merely accepting a Firebase ID token as an MCP access token is insufficient. Final package/version selection follows the compatibility gate, without changing the agreed customer behavior. Use the provider's OAuth-only mode and review its browser-session JWT endpoints/headers so they cannot be confused with MCP access credentials. Protect stored refresh credentials using supported provider settings; do not introduce plaintext token logs or custom token cryptography.

The issuer must provide the discovery and client registration mode needed by the actual client. Enforce PKCE, exact registered redirect matching, one-time expiring authorization codes, audience/resource binding, token expiry, refresh-token rotation/reuse handling and revocation. Verify issuer, intended resource and scopes on each tool request. Constrain client-registration/metadata fetching to prevent SSRF and arbitrary redirect registration. Keep private signing material in the existing secure deployment configuration and out of source, browser bundles and traces.

### Grant and ownership contract

Proposed `mcp_connections` records associate an internal connection ID with verified account UID, OAuth client, selected internal app IDs, read scopes, creation/expiry/revocation timestamps and a permission version. OAuth-provider collections are namespaced separately from existing users/subscriptions. The provider's identity is linked to the existing Firebase UID through verified server context, never by trusting an email or a model argument.

Every tool execution resolves:

`allowed apps = selected apps in an active connection ∩ apps currently owned by its verified account`

Inputs cannot set the actor UID, tenant ID, grant, scope, retrieval cutoff, model or budget. Reject the entire request if it asks for an app outside the allowed set. Expose only selected/currently owned apps in discovery tools. Recheck permission/source state before returning retrieval results. A cached query vector does not authorize reading anything.

Connection revocation and scope reduction use a durable grant lookup on every call; a still-unexpired token cannot bypass a revoked grant. Revocation stops future reads; it cannot recall evidence already delivered to a third-party agent. Widening permissions/new apps requires consent. Verify these behaviors across separate Lambda instances, not only a single process.

### Proposed first tool set

Tool names are implementation proposals; all inputs use strict Zod schemas and bounded outputs.

| Tool | Behavior |
| --- | --- |
| `listApps` | Return only apps selected for this connection that the customer still owns. |
| `listReviews` | Paginated reviews with deterministic app/rating/category/date/version filters. No raw Mongo filters or regex supplied by the agent. |
| `getReview` | Return one authorized review by ID with a validated source reference. |
| `searchReviews` | Semantic retrieval over authorized indexed reviews, with supported metadata filters and citations. |
| `searchDocuments` | Semantic retrieval of authorized document passages with filename/page/heading references. No raw S3 credentials or file-management capability. |
| `getReviewStatistics` | Exact counts and distributions from stored reviews matching the approved scope/filters. State collection coverage and date boundaries. |
| `getReviewTrends` | Bounded daily counts from the same deterministic statistics service. Do not infer exact trends from vector-hit frequency. |

Return structured evidence with IDs, source references, applied filters and completeness/readiness limits. Labels such as “sampled semantic matches” and “currently stored reviews” prevent the client from confusing retrieved samples with all platform feedback. Treat review/document text as untrusted data. Read-only tool annotations help clients explain actions; authorization still belongs in backend code.

### Safe migration out of the owner-only pilot

Existing search, assistant statistics and query embedding generation contain independent owner gates. Add a shared, trusted authorization service and a distinct MCP grant policy. MCP access requires an active grant, current ownership, relevant service flag and budgets. Preserve the old owner-pilot behavior for existing web/internal AI callers.

The existing `assertAIOwner` also enforces provider-key availability and raw-tracing-disabled checks. Preserve those configuration guards when separating pilot eligibility; a grant does not bypass missing credentials, unsafe tracing configuration or budgets.

Do not remove `AI_OWNER_UIDS` checks globally or add a caller-controlled `skipAuth`/`allowOwnerBypass` argument. Test that a non-owner account with a valid MCP grant can use only its selected apps, while the same account remains denied on existing owner-only internal surfaces. General customer opt-in is the intended feature outcome; an owner-only pilot is a release test, not the completed customer feature.

### Customer semantic readiness

A normal customer grant is not enough to produce searchable vectors. Existing review/document embedding producers and jobs are independently owner-gated (`libs/ai/embeddings.ts`, `libs/documents/embeddings.ts`, `libs/jobs/review-jobs.ts`). The MCP read adapter must not pretend those gates disappear or that every registered account already has an indexed corpus.

Feature 06 includes a readiness check and, where required to meet the agreed customer feature, a bounded eligibility adaptation of the **existing** ingestion/embedding workflow. Use explicit account/app semantic enablement, existing spending reservations and controlled job processing. Keep the existing owner-pilot restrictions on unrelated callers. Queued work must recheck current account/app eligibility before provider spending; connection revocation must not become a way to continue unapproved new work.

This is internal data preparation, not an agent-exposed ingestion/backfill tool or a parallel pipeline. Any historical backfill or paid preparation still needs the applicable explicit allowance before execution. If preparation is not enabled, show “not ready” with a supported setup path rather than silently returning an empty result as evidence of no complaints. A complete first-release demonstration must include ordinary-account readiness. If that is unverified, customer semantic onboarding remains unfinished; precomputed search fixtures alone cannot satisfy customer semantic acceptance.

### Proposed usage and cost controls

- Reuse existing tenant/user/global token and spending reservations. Maintain one customer budget across all their connections and account-level AI use; reconnecting does not reset it.
- Keep the existing shared semantic-search cap of ten calls per minute per tenant. Add atomic Mongo-backed MCP tool admission limits; do not depend on a process-local map.
- Proposed initial MCP-specific monthly ceiling: 1,000 semantic searches per account, additionally limited by the existing stricter global/token/request budgets. Exact configuration is reviewed before enablement; no `.env` values are changed by this plan.
- Reuse the 1,000-character question limit, existing 2,048-token conservative query bound and retrieval caps: up to six review hits/four document passages. Bound pagination and total response bytes (proposed 128 KiB), date windows and execution deadlines.
- Preserve existing query caching and content-hash/model-version deduplication. Separate review/document searches may each need an embedding on a cache miss; do not promise one embedding covers both without validating profile compatibility.
- MCP reads do not trigger source ingestion, historical backfills, reindexing or automatic paid retries. Missing indexes, unindexed data, disabled features and exhausted quotas produce clear safe errors or bounded availability information.
- The external agent can keep reasoning outside our service. Our server limits its requests and spend, rather than claiming control over the client's entire agent loop.
- Audit connection creation/change/revocation, tool name, outcome, latency, account/connection correlation and usage. Never log access/refresh tokens, cookies, authorization codes, private keys or raw retrieved content by default. Existing metadata-only LangSmith export remains optional and bounded.

### Cost expectations

No new database service, hosted vector provider, Redis, queue, managed identity subscription or always-on worker is proposed. Reuse the current M0 cluster and AWS resources, with explicit storage and execution limits. Actual Lambda/API Gateway/logging/data-transfer costs still depend on usage and the account's allowances; no blanket free-hosting guarantee is made.

The code uses `text-embedding-3-small`; its [official model page](https://developers.openai.com/api/docs/models/text-embedding-3-small) currently lists $0.02 per million input tokens. At an illustrative 500 tokens per uncached query, 1,000 query embeddings cost about $0.01; 10,000 cost about $0.10. This excludes review/document ingestion, other AI features, external-agent subscriptions and AWS charges. Cached searches need no new embedding call but still count toward request limits. Verify current price before a live rollout; rate-limit availability is not a free-inference credit.

## Feature-by-feature implementation roadmap

All paths under new `mcp`/`oauth` directories below are proposed additions. Existing source references above are confirmed. No code has been created for these features during planning.

### Feature 01 — Prove MCP and account-authorization compatibility

The initial Better Auth candidate failed its storage check. The replacement uses single-document conditional writes. See [current results](MCP_ROLLOUT.md).

**Learning focus:** Learn how MCP exposes tools and how protocol compatibility differs from an agent model.

**Outcome:** establish the smallest viable architecture before exposing any customer data.

- Proposed work: test the official TypeScript MCP SDK in Node 22/CommonJS/esbuild; prove API Gateway ↔ web Request/Response adaptation and bounded JSON handling; check Claude transport negotiation and the selected OAuth library's Firebase identity bridge/Mongo adapter.
- Proposed modules: `apps/api/src/libs/mcp/transport.ts`, `libs/oauth/`, isolated fixtures/tests; package manifests only after approval.
- Verification: offline protocol/adapter tests, artifact/import checks, current dependency audit, deadline/cancellation checks and documented issuer/client-registration feasibility. Check M0 atomic/transaction behavior and unique-index readiness for issuer state in an authorized isolated environment; bound adapter operations before enabling routes. Test legacy/current protocol behavior supported by the actual client.
- Security: synthetic data only, deployment flag off, no publicly usable unauthenticated data tools. Bound Mongo transaction retries; the candidate adapter's default 120-second retry window exceeds the existing 28-second request budget.
- Done: transport and identity bridge have evidence, package choices/versions are recorded, and no new paid service is required. If the candidate fails, stop that path and return with the smallest compatible alternative before replacing existing authentication.
- Complexity: medium/high investigation. Rollback: remove isolated modules/dependencies; existing app unchanged.

### Feature 02 — Selected-app grants and shared authorization

**Learning focus:** Learn the difference between an authenticated account and permission to read a particular app.

**Outcome:** prove that a connection cannot read another customer's or unselected app's data.

- Proposed work: add connection/grant schemas and indexes; extract current account/app ownership checks into reusable backend authorization; separate MCP grant eligibility from existing owner-pilot policy.
- Proposed modules: `apps/api/src/libs/mcp/authorization.ts`, `libs/models/mcp-connection.ts`, existing search/AI access boundaries where needed.
- Verification: two customers with owned, unselected and newly added apps; forged UID/tenant fields; foreign/mixed app lists; deleted apps; revoked/narrowed grants; unchanged owner-only internal routes. Verify before spending or querying evidence.
- Security: derive identity from verified credentials, scope all queries, validate grant/index readiness, use consistent safe denials. No synthetic test grant can be used as production authentication.
- Done: negative cross-tenant tests pass across app discovery, reads, statistics and retrieval entry points. No blanket removal of existing safeguards.
- Complexity: medium. Rollback: additive records retained/revoked; MCP flag off; original policies retained.

### Feature 03 — Secure customer sign-in and delegated credentials

**Learning focus:** Learn how OAuth delegates limited access while retaining the existing Firebase login.

**Outcome:** a client can request permission using the customer's existing account and obtain correctly scoped, revocable access.

- Proposed work: implement the proven OAuth issuer integration, protected-resource metadata, authorization/token/refresh/revocation endpoints, consent binding and client restrictions. Fix relevant existing login cookie-unit/recent-auth/origin issues before using that path for new authorization.
- Proposed modules: `apps/api/src/functions/mcpAuth/`, `libs/oauth/`, `apps/web/src/lib/mcp/`, existing login/session modules.
- Verification: expired/wrong-resource/wrong-scope credentials, one-time-code replay, missing/invalid PKCE, redirect mismatch, cross-account login/consent mismatch, refresh-token reuse, concurrent refresh and revocation across instances. Confirm Firebase sessions never become agent credentials.
- Security: standard-library/provider verification; no custom cryptographic scheme. Separate secrets, durable state, bounded registration/metadata fetches and authentication endpoint abuse controls.
- Done: a controlled protocol client can authorize and revoke a selected-app grant; fail-closed tests pass. No production identity migration.
- Complexity: high. Rollback: disable new authorization routes and revoke grants; existing Firebase login remains available.

### Feature 04 — Connection and consent screens

**Learning focus:** Learn how consent and revocation become a usable customer experience.

**Outcome:** customers can understand and manage what Claude may read.

- Proposed work: add the owned-app picker, plain read-permission/data-sharing explanation, consent confirmation, connection list and disconnect/narrow-access actions. Add Claude setup instructions and useful expired/revoked/error states.
- Proposed modules: `apps/web/src/app/dashboard/connections/`, `src/components/mcp/`, a lightweight authenticated grant-management proxy and dashboard navigation.
- Verification: only owned apps appear; forged submitted IDs fail server validation; account switching, stale forms, empty app lists, reconnect, mobile and keyboard flows work. Revocation applies on the next tool request.
- Security: CSRF/origin protection, bind consent to the actual OAuth request, no tokens or credentials printed in UI or pasted by users.
- Done: the proposed customer journey is usable with an integration-test client. Approval wording is clear and connection operations never change review/task/document contents.
- Complexity: medium. Rollback: hide the page/link and disable connection creation; keep revocation available for existing grants until safely retired.

### Feature 05 — Read tools and exact statistics

**Learning focus:** Learn why database counts and bounded read tools are separate from model reasoning.

**Outcome:** an authorized client can browse feedback and obtain reliable stored-data counts without an AppReviewQuest model call.

- Proposed work: introduce the MCP server/tool registry and scoped read services; extract reusable review/statistics operations from Next/assistant boundaries without changing existing API behavior. Add the deterministic tools in the tool table; semantic tools arrive in Feature 06.
- Proposed modules: `apps/api/src/functions/mcp/`, `libs/mcp/tools.ts`, `libs/feedback/`, existing statistics/review modules.
- Verification: strict schemas, source-ID authorization, bounded pagination, exact fixture counts/date boundaries, unknown tool rejection and equivalence with existing review contracts. Test using a non-owner customer account with an approved grant.
- Security: read-only tool allowlist, no client-supplied database operators/URLs, per-tool authorization and serialized field allowlists. Do not return unrelated account fields or task references.
- Done: app listing, review listing/detail and exact statistics/trends work through the MCP endpoint and cannot escape the grant.
- Complexity: medium. Rollback: disable MCP tools; retain existing web routes and data.

### Feature 06 — Semantic review/document search and usage limits

**Learning focus:** Learn how an external agent uses embeddings/vector retrieval without running our own answer-generation agent.

**Outcome:** the customer can ask natural-language feedback questions and receive scoped evidence without uncontrolled spending.

- Proposed work: adapt existing semantic services/query embedding policy to verified MCP contexts; preserve source validation, model/hash versioning and quotas. Verify index/readiness for each data source; expose review and document search with citations and explicit limitations. Where customer data is not indexed, adapt existing producer/job eligibility under explicit account/app enablement and quotas; no blanket owner bypass or agent-triggered backfill.
- Proposed modules: `libs/mcp/`, existing `libs/search/`, `libs/ai/usage.ts`, `libs/jobs/` storage/ingestion boundaries as needed. Reuse existing background ingestion; do not create a parallel embedding pipeline.
- Verification: grant checks before provider calls and again before response, cached-vector revocation, source deletion/revision changes, foreign citations, budget exhaustion, cache hits/misses and retry uncertainty. Use mocked providers and offline retrieval fixtures first. Exercise a normal non-owner account through eligible source preparation/indexing and retrieval, with unauthorized preparation and revoked/disabled eligibility denied.
- Security: no paid automatic backfill/search retry; no global owner-pilot bypass; usage shared across connections. Untrusted document instructions cannot grant permissions or add tools.
- Done: semantic tools retrieve relevant evidence, deny cross-customer access, preserve exact-count separation and enforce configured budgets. A normal account has a verified path to an indexed authorized corpus. If that path is missing, the feature remains unfinished; read-only fixture success alone is insufficient.
- Complexity: medium/high integration. Rollback: disable semantic MCP tools and pending ingestion work; deterministic read tools continue where enabled. Do not delete source documents or usage history.

### Feature 07 — Claude pilot and customer rollout

**Learning focus:** Learn how offline tests, real client behavior and a production rollout provide different evidence.

**Outcome:** demonstrate the complete feature in a real Claude connection, then enable customer opt-in safely.

- Proposed work: use a controlled account with two apps and a second customer fixture; authorize only one app, ask a semantic question, request exact counts, inspect citations, then revoke. Check that a non-owner account uses its own grant and its eligible indexed data; do not rely solely on manually preseeded vectors. Review readiness, usage and operational logs before broader enablement.
- A real cloud connection needs a public HTTPS endpoint. Any staging deployment, external account setup and paid fixture calls require their normal explicit authorization; this plan does not create those resources. Start offline and reuse existing synthetic evaluation data where possible.
- Verification: Claude discovery/consent/tool calls/expiry/refresh/revocation; attempted reads of unselected/foreign apps fail; no raw secrets/content leak into logs. Use a deliberately capped live AI allowance, with no automatic billable retry.
- Done: a recorded, reproducible evidence-grounded Claude demo proves the full read-only scope; customer onboarding and rollback instructions are saved. Initial owner/cohort testing is followed by intended eligible-customer opt-in, within configured caps.
- Complexity: medium, with external-client and production-readiness dependencies. Rollback: stop new connections and revoke affected grants or disable MCP; leave ordinary SaaS behavior and customer data intact.

### Feature 08 — ChatGPT follow-up

**Learning focus:** Learn what is reusable across MCP clients and what depends on platform review/distribution.

**Outcome:** reuse the same backend for verified ChatGPT access when its connection/distribution requirements are met.

- Proposed work later: recheck current account eligibility, publisher verification/publication route, OAuth/client metadata and reviewer requirements; prepare isolated reviewer fixtures and a compatible connection guide. No new read/write tools or second data pipeline.
- Verification: real authorized ChatGPT tool discovery and calls, selected-app isolation, evidence, expiry and revocation. Protocol-only tests are not proof of live ChatGPT support.
- Done: the chosen ChatGPT route is actually available and end-to-end verified; public listing requires its own approved submission/publication action.
- Complexity: uncertain external review/availability. Rollback: disable only ChatGPT client authorization; Claude and existing grants remain separately controllable.

## Release acceptance and regression gates

- Core existing ingestion, review/task contracts, subscriptions and dashboard behavior retain their regression checks. New schemas are additive; no customer data reset or broad infrastructure replacement.
- Build/type/package the web and backend with safe test configuration and Node 22. Run relevant auth/grant/protocol/retrieval/service tests before live testing.
- A customer cannot read another customer's apps, an unselected app, a newly added app without consent, removed/deleted sources or data after revocation. Test returned references and errors as well as content.
- Agents receive no write-capable tool, browser cookie, shared backend key or unrestricted network/database capability.
- Exact counts match the selected stored corpus; semantic matches carry citations and do not claim exhaustive coverage.
- Both request and AI spending limits survive new connections and separate Lambda instances. Missing configuration/readiness fails safely.
- Existing security-remediation notes remain relevant; this MCP plan does not claim that every earlier medium-priority SaaS issue has been fixed.
- The first Claude release must be demonstrated through Claude. ChatGPT support remains a separately verified later delivery.

## Decisions intentionally left to the implementation gates

The exact SDK/OAuth package versions, canonical endpoint/issuer URLs, client-registration mode, deployment wiring and final caps are selected from compatibility evidence, current documentation and existing account settings. The behavior above is the contract; a failed feasibility check must return a concrete alternative rather than silently add a paid identity service, weaken authorization or replace Firebase login.

All eight features are in scope. Public deployment, paid evaluation and directory publication remain separate.

## Research references

- [MCP transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [TypeScript SDK HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http.html). Latest protocol/SDK behavior differs from older tutorials; verify actual client compatibility during Feature 01.
- [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp): current guidance includes Free accounts with one custom connector; remote Claude Desktop connections are cloud-brokered too.
- [ChatGPT custom-server access](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), [authentication](https://developers.openai.com/plugins/build/auth), [public plugin availability](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt), [submission](https://developers.openai.com/plugins/deploy/submission). The owner has a personal account; do not assume a private Business/Enterprise/Edu testing workspace or guarantee public approval.
- [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider), [Mongo adapter](https://better-auth.com/docs/adapters/mongo). Candidate only; Firebase bridge and Lambda packaging remain implementation feasibility gates.
- [Embedding model and pricing](https://developers.openai.com/api/docs/models/text-embedding-3-small). Query-price examples are not a full hosting or ingestion estimate.
