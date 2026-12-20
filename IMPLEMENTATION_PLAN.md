# AppReviewQuest — Feature-by-Feature Implementation Plan

Last updated: 2026-11-10

## Working agreement

- Implement **one feature at a time**. Completing this roadmap is not authorization to implement every feature in one session.
- Explain the concept, trace the existing code, make a small change, verify it, and review the result with the owner before continuing.
- Keep the existing SaaS working. Preserve customer data, API contracts, subscription behavior, and Git histories.
- Aim for **free or near-free hosting and services**. AI inference and embedding calls are a separate owner-planned expense. The earlier $10 combined budget and $7 AI cap are superseded; no replacement dollar cap is assumed.
- Keep configurable quotas, token budgets, bounded retries, and concurrency limits even though AI calls have a separate budget.
- Reuse MongoDB, AWS, Firebase, the existing frontend host, and the email service. No automatic paid upgrades or new cloud providers.
- Use a **monorepo** with separate web and Lambda deployments. Next.js owns the UI, session cookies, and lightweight request forwarding. Lambdas own heavy backend work, AI analysis, ingestion, orchestration, and eventually authoritative business operations.
- Keep Serverless Framework v3 for now. Feature 03 verifies CloudFormation runtime overrides for Node.js 22 before new Lambda deployments.
- Start AI rollout with an owner-account allowlist, then opt-in Pro tenants. Do not change Free entitlements incidentally.
- Production traces must exclude review/document bodies, credentials, and personal information. Authorized redacted excerpts may go to the model provider.
- No production deployment, infrastructure migration, data backfill, or model call is implied by a local refactor.

## Status

| Feature | Status | Deliverable |
| --- | --- | --- |
| 01 — Monorepo foundation | Complete; owner advanced to Feature 02 | npm workspaces; web/API source organization; local build and packaging checks |
| 02 — Existing classifier and regression baseline | Complete; owner advanced to Feature 03 | Reliable backend and relevant web tests; documented review lifecycle |
| 03 — LangChain classification and safeguards | Complete locally; owner advanced to Feature 04; live rollout checks pending | Validated structured outputs; safe provider adapter; usage accounting |
| 04 — LangSmith tracing and initial evaluation | Implemented locally; owner advanced to Feature 05; label/live checks pending | Metadata-only traces, synthetic seed fixtures, scoring/comparison commands |
| 05 — Reliable review ingestion and embeddings | Implemented locally; owner advanced to Feature 06; rollout checks pending | Atomic source identity, leased jobs, versioned vectors, controlled backfill, local-model benchmark |
| 06 — Atlas semantic review search | 06F fixture checks pass after calibrated score filter; independent label/quality and rollout checks remain | Protected search UI/API, configurable relevance floor, cached-only Atlas evaluation |
| 07 — Document ingestion and embeddings | 07A/07B implemented; dev bucket/policy created and live S3 adapter verified; application rollout pending | Private upload APIs, quota cleanup, dev S3 storage, safe live smoke report |
| 08 — Ask Your Reviews | Planned | Combined review/document RAG, citations, exact statistics tools |
| 09 — Secure investigator tools | Planned | Typed read/draft tools using authorized backend domain services |
| 10 — LangGraph investigation and approval | Planned | Durable checkpoints, bounded agent execution, approval, idempotent quest creation |
| 11 — Scheduled issue detection | Planned | Opt-in recurring investigations, summaries, proposals, deduplication |
| 12 — Expanded evaluation and operations | Planned | Adversarial benchmarks, capacity/cost measurements, recovery and deletion verification |

## Confirmed starting architecture

The initial audit inspected `/Users/joey/Documents/Projects/review-alert` and the sibling `review-alert-api` repository. Paths below use their intended monorepo locations; source files are moved in Feature 01.

- Web: Next.js 14.2.35, React 18, TypeScript, MUI, Firebase client/Admin authentication, Mongoose, Lemon Squeezy, Jest 30, Testing Library.
- API: TypeScript, AWS Lambda, REST API Gateway, Middy, Serverless Framework v3.40.0 (lockfile), esbuild, Mongoose, OpenAI SDK, store scraper dependencies.
- API infrastructure: `apps/api/serverless.ts`; functions in `apps/api/src/functions/updateReviews` and `apps/api/src/functions/schedule`.
- Existing Lambda deployment configuration targets Node 20 although package engine declarations target Node 22. The scheduled function has a 900-second timeout; generated local artifacts show a six-second HTTP-function timeout. Generated artifacts are not proof of live deployment state.
- Existing scheduler runs every two hours. No application SQS workers or customer-document storage integration was found. The configured S3 bucket is for deployments.
- The only confirmed model integration is `apps/api/src/libs/services/classify.ts`: sentiment, category, priority, and a one-sentence summary. It calls `o4-mini-2025-04-16`, requests JSON, and checks only for a results array.
- No embeddings, vector retrieval, document RAG, LangGraph, LangSmith, AI response drafting, or automated AI task creation exists yet.
- User ownership is individual-account based: Firebase UID maps to `users.uid`; `reviews.user` and `quests.user` refer to MongoDB user ObjectIds. Apps are embedded in users. Internal `apps[]._id` differs from external store `apps[].appId`.
- Both local DB connection strings point to the same Atlas-style host/database. Tier, version, actual indexes, data volume, and production configuration remain unverified.
- Existing quest creation is in `apps/web/src/app/api/quests/route.ts`; `apps/web/src/lib/services/quests.ts` is a browser HTTP client. Extract actual business logic before reusing it from Lambda.

### Findings to preserve and address incrementally

- Manual ingestion inserts without deduplication; scheduled ingestion matches reviewer name/date without an atomic unique source key.
- Collection is bounded to roughly ten recent reviews and scheduled processing applies a one-day cutoff. Coverage must be visible.
- Reviews lack source review IDs/URLs and app-version metadata. Historical versions must not be invented.
- Classification output IDs are not restricted to the submitted tenant/app batch before updates.
- Web/API schemas differ: backend review summaries and frontend app/gamification/subscription fields are inconsistent.
- Backend connection caching is ineffective; frontend connection promise handling needs consistent awaiting and failure recovery.
- API keys are not end-user authorization. New backend user operations must verify identity and app ownership.
- Web rate limiting and some concurrency controls are process-local; AI quotas must be durable.
- App deletion does not currently clean up derived data. New retrieval must exclude removed apps immediately.
- Quest retries have no durable action idempotency key. Some XP call sites pass Mongo IDs to code expecting Firebase UIDs.
- Scheduled handler signature/error handling needs correction before relying on retries.
- The initial selected review/quest test run reported four failed suites, 44 passed and 47 failed tests, including Request polyfills, stale PUT imports, mock mismatches, timeouts, and open handles. These are a baseline, not evidence that all corresponding production behavior fails.
- Backend `npm test` is currently a placeholder; there is no backend test baseline yet.

## Target architecture and boundaries

```text
apps/web       Next.js UI, session handling, lightweight API forwarding
apps/api       Lambda handlers, workers, AI, retrieval, schedules, backend operations
packages/contracts   Browser-safe DTOs, enums, validation schemas as extracted
packages/domain      Node-only domain logic and repositories as extracted
```

Use npm workspaces and independent deployment commands. Do not add Turborepo, Nx, shared-package publication, or paid build services for this scale. Shared packages are introduced when real consumers need them, not filled with speculative abstractions.

```mermaid
flowchart TB
    UI[Next.js dashboard] --> BFF[Session handling and lightweight proxy]
    BFF --> API[API Gateway and authorized Lambda API]
    API --> Jobs[(MongoDB jobs and runs)]
    Jobs --> Dispatch[Durable dispatch and reconciliation]
    Dispatch --> IQ[Interactive SQS queue]
    Dispatch --> BQ[Background SQS queue]
    IQ --> Agent[Investigation Lambda]
    BQ --> Worker[Ingestion and automation Lambda]
    Stores[Existing store collectors] --> Reviews[(Canonical reviews)]
    Reviews --> Jobs
    API --> S3[Private document uploads]
    S3 --> Worker
    Worker --> Evidence[(MongoDB evidence and vector index)]
    Agent --> Graph[LangGraph]
    Worker --> Graph
    Graph --> LC[LangChain models and validated tools]
    LC --> Retrieval[Authorized retrieval and deterministic statistics]
    Retrieval --> Evidence
    Retrieval --> DB[(Reviews / documents / quests)]
    Graph --> CP[(MongoDB checkpoints)]
    UI --> Approval[Backend approval API]
    Approval --> Action[Approved backend quest service]
    Action --> DB
    Schedule[Existing AWS scheduler] --> Jobs
    LC -. redacted traces .-> Smith[LangSmith]
    Graph -. redacted traces .-> Smith
```

The backend verifies forwarded Firebase sessions independently. Queued work contains trusted server-derived identity references, never session tokens. The eventual Lambda quest service owns task creation; migrate existing Next.js business endpoints gradually while preserving public contracts. Do not keep duplicate write implementations.

## Feature 01 — Monorepo foundation

**Purpose / learning:** Understand a workspace, a deployable app, and a shared package; learn why one repository does not require one deployment.

**Affected areas:** Root package/lockfile/README, `apps/web`, `apps/api`, app-local TypeScript/Jest/build paths, deployment documentation, history-import provenance.

**Implementation:**

- [x] Save this plan before implementation.
- [x] Preserve both existing Git histories in the destination repository; leave the sibling API repository intact as a recovery source.
- [x] Move existing frontend sources/configuration to `apps/web`; import backend tracked sources into `apps/api`.
- [x] Use a private root npm workspace and explicit web/API development, build, test, and packaging scripts.
- [x] Consolidate dependency resolution into one root lockfile while preserving existing locked versions where practical; avoid unrelated upgrades.
- [x] Keep environment files app-local and ignored; never import generated deployment artifacts or credentials.
- [x] Reserve shared-package locations without moving business logic in this feature.
- [x] Document root commands, independent deployments, local environment placement, and provider root-directory changes needed for a future deployment.

**Security / cost:** No infrastructure/model calls, deployment, DB migration, or new paid service. Check that secrets and ignored build outputs are not tracked.

**Verification / acceptance:** Source parity, history ancestry, workspace install, Next.js build, deterministic representative web tests, API packaging without deploying, separate app dependency resolution. Record existing failures separately; explain environmental blockers rather than claiming checks passed.

**Complexity:** Medium. **Rollback:** Original commits and sibling API checkout remain available; revert migration changes before production rollout. Stop here for owner review.

**Completion record:** See [Feature 01 verification](docs/FEATURE_01_MONOREPO.md). Both histories are preserved on `codex/monorepo-setup`; application reorganization remains uncommitted. Web production build, 45 deterministic tests, clean offline workspace installation, API packaging, and packaged-handler initialization passed. No infrastructure or customer data was changed. Feature 02 has not started.

## Feature 02 — Existing classifier and regression baseline

**Purpose / learning:** Trace a review from collection to normalization, persistence, classification, dashboard, and manual quest creation.

**Dependencies:** Feature 01. **Affected areas:** API classifier/collectors/DB helpers; web review/quest tests and server services.

- [x] Explain the existing lifecycle using one representative review.
- [x] Add backend Jest tests with mocked providers and isolated test configuration.
- [x] Repair relevant web test environments, stale route expectations, mocks, and open handles.
- [x] Characterize classifier categories, summaries, empty input, malformed output, and provider failure behavior.
- [x] Add authorization and schema contract fixtures covering both apps.
- [x] Correct connection caching, scheduled invocation shape, and UID/ObjectId contracts where required by the baseline.

**Security / cost:** Tests must never default to production DBs, scraper APIs, email, or paid model calls.

**Acceptance:** Relevant tests are reliable and existing contracts are documented; no unrelated gamification rewrite. **Complexity:** Medium. **Rollback:** Revert isolated corrections; retain characterization fixtures.

**Completion record:** [Feature 02 walkthrough and verification](docs/FEATURE_02_CLASSIFIER_BASELINE.md). At that checkpoint, `npm run test:baseline` passed 136 tests across 13 suites; the wider web suite remained red outside the focused baseline. Both builds and backend type checking passed. Three TODO assertions covered deferred validation/ID safety/summary schema work; Feature 03 now resolves them. No live model calls, infrastructure updates, or customer data changes occurred.

## Feature 03 — LangChain classification and safeguards

**Purpose / learning:** Compare direct model calls, prompt templates, structured output, runtime validation, retries, and usage accounting.

**Dependencies:** Feature 02. **Affected areas:** API `ai` and `security` modules, existing classifier, backend contracts.

- [x] Add exact compatible LangChain/core/OpenAI/Zod dependencies only now.
- [x] Preserve the classification result contract and taxonomy; require server-derived identity context in the internal classifier, keeping it a plain structured-output operation.
- [x] Configure GPT-6 Luna as the replacement candidate using Responses API, bounded outputs, and no hosted tools. SDK request compatibility is tested; live quality/account-access evaluation remains a Feature 04 rollout gate.
- [x] Require enum/schema validity, one accepted result per submitted ID, and tenant/app/batch-scoped database updates.
- [x] Align the frontend summary schema/type contract with the existing backend output; turn Feature 02's pending contract assertions into passing checks.
- [x] Add bounded token batches, timeouts, total retry limits, and pending/failed/deferred analysis states.
- [x] Introduce durable per-user, per-tenant, and global usage reservations; make dollar/token ceilings configurable rather than assuming the superseded budget.
- [x] Retain Serverless v3; override generated Lambda runtimes to Node 22, set esbuild target, and reject packages containing another runtime.

**Security / tests:** Foreign IDs, invalid enums, duplicate/missing output IDs, oversized batches, provider failures, quota races, and secret-free errors.

**Acceptance:** Validated classification preserves result fields and enforces configured admission limits. Manual ingestion additionally requires a verified Firebase session; API-key-only callers must migrate. **Complexity:** Medium. **Rollback:** Disable classification while preserving collected reviews with deferred status. Automatic replay arrives in Feature 05; do not restore a retired model blindly.

**Completion record:** [Feature 03 implementation and learning guide](docs/FEATURE_03_LANGCHAIN_CLASSIFICATION.md). Focused baseline: 189 passing tests across 22 suites, with no TODOs; API type check, web build, clean offline lockfile install, Node 22 packaging, both packaged-handler imports, and manual invalid-body rejection passed. No deployment, live model call, production data change, or new hosting service. Classification remains disabled by default. Live model evaluation and real MongoDB quota integration checks are required before rollout. Feature 04 has not started.

## Feature 04 — LangSmith tracing and initial evaluation

**Purpose / learning:** Inspect a trace, understand token/cost/latency data, and compare outputs to human labels.

**Dependencies:** Feature 03. **Affected areas:** Tracing adapter, classification fixtures, evaluation scripts.

- [x] Add LangSmith with separate development/production project names and controlled trace ingestion; no account projects were created remotely.
- [x] Hide inputs/outputs; allowlist metadata and replace provider errors with safe codes before export.
- [x] Record execution ID, pseudonymous tenant reference, model/prompt/schema versions, tokens, estimated known cost, retries, and latency.
- [x] Start with 70 synthetic seed reviews across all categories, ambiguity, sentiment, and English/Spanish examples, with proposed labels.
- [ ] Independently review the proposed labels; do not claim synthetic labels are human-reviewed ground truth.
- [x] Add deterministic schema/ID checks and classification metrics, report comparison, and separately enabled token-bounded live evaluation.
- [x] Await explicit trace ingestion before returning; keep safe local audit logs independent of LangSmith availability.
- [ ] Verify a real development-account trace and benchmark live model quality/latency before enabling production classification.

**Acceptance:** One safe trace and a repeatable versioned evaluation report. Initial targets: sentiment macro-F1 >= .90, category macro-F1 >= .80, priority agreement >= .80, schema/ID validity 100%; explain small-sample limits. **Complexity:** Small/medium. **Rollback:** Disable export; keep local accounting and fixtures.

**Local implementation record:** [Feature 04 walkthrough](docs/FEATURE_04_LANGSMITH_EVALUATION.md). Metadata-only SDK requests are verified against fake HTTP; an offline oracle smoke report validates the scoring harness, not model quality. The focused baseline passes 205 tests across 24 suites; API type checking and Node 22 packaging pass. No deployment, real trace upload, live inference, or new paid infrastructure. Hosted LangSmith datasets/experiments have not been created. Classification and trace export remain off by default; independent label review and real-service verification remain pending. Feature 05 has not started.

**Owner-requested addition:** Persist minimal terminal classification summaries in `ai_runs`, separate from quota accounting. Include server-derived tenant ownership, safe statuses/errors, versions, attempts/retries, known usage/cost, and timestamps; exclude review content and raw errors. Retain 30 days via existing scheduled cleanup. Writes are best effort and must not replace future durable agent-action auditing. Updated focused baseline: 217 tests across 25 suites; API type checking, Node 22 packaging, and offline evaluation smoke pass. No production data or infrastructure changes.

## Feature 05 — Reliable review ingestion and embeddings

**Purpose / learning:** Understand source identity, content hashes, embedding vectors, asynchronous jobs, and why metadata changes need not regenerate vectors.

**Dependencies:** Features 03–04. **Affected areas:** Collector adapters, review contracts, `ai_jobs`, `ai_evidence`, embedding worker.

- [x] Unify manual and scheduled normalization; always return empty arrays rather than undefined.
- [x] Capture platform IDs, trusted source references, reported timestamps, and app versions where provided; document fallback limits.
- [x] Add atomic source-registry upserts, safe retry behavior, bounded page/cursor adapters, and persisted partial/failure coverage.
- [x] Preserve adopted legacy review IDs and historical duplicates; distinguish separate source IDs competing for a legacy row.
- [x] Store evidence separately; use OpenAI text-embedding-3-small at 512 dimensions, opt-in only.
- [x] Hash exact normalized/redacted input plus the versioned profile; cache and coalesce matching inputs without merging review identities.
- [x] Batch at most 32 inputs / 25,000 aggregate token bound; use durable enqueue intent, app/job leases, fencing, and conservative uncertain-call recovery.
- [x] Backfill stored reviews by tenant/app in resumable newest-first pages of 100, with 70% capacity checks; pause optional vector writes at 80%.
- [x] Run a pinned Transformers.js/MiniLM English-only local benchmark and provide an offline comparator for saved hosted vectors. Real hosted comparison remains pending; do not infer multilingual equivalence.
- [ ] Verify live scraper compatibility, Atlas headroom/permissions, and real embedding-provider access/quality before production enablement. Legacy Chrome DOM coverage is explicitly unverified.

**Security / tests:** Tenant-scoped deduplication, source ownership, repeated import, changed content, metadata-only changes, crash/resume, quota exhaustion, no duplicate embedding calls.

**Acceptance:** An unchanged ingestion/backfill run creates no duplicate reviews/evidence or paid embedding work. **Complexity:** Medium/high. **Rollback:** Stop embedding jobs; canonical collection remains operational.

**Implementation record:** [Feature 05 walkthrough](docs/FEATURE_05_INGESTION_EMBEDDINGS.md) and [real local MiniLM benchmark](docs/benchmarks/FEATURE_05_MINILM.json). Reuses the two existing Lambdas and MongoDB; no SQS, new cloud service, or production deployment. Isolated local MongoDB checks exercise actual concurrent writes/leases/quotas with fake providers. The optional local CPU model ran from pinned public weights, including an offline cached run. Jobs/embeddings/backfill/worker flags default off. Atlas Vector Search and a search endpoint remain Feature 06; no vector index or live OpenAI embedding call was made here.

**Verification:** 250 focused tests / 29 suites and 22 isolated MongoDB integration scenarios passed, along with API type checking, web build, Node 22 packaging, and both packaged-handler imports. The temporary test server was stopped. Future work should split large roadmap features into smaller agreed learning steps before implementation.

## Feature 06 — Atlas semantic review search

**Purpose / learning:** Query embeddings, compare lexical/semantic search, and see how filtering differs from post-filtering.

**Dependencies:** Feature 05 and live Atlas verification. **Affected areas:** Retrieval service, vector index definitions, search API/UI.

**Small-step agreement:** Complete and review 06A (index/diagnostics), then 06B (backend retrieval with an existing query vector), 06C (budgeted query embeddings/authenticated API), and 06D (UI/hybrid retrieval/evaluation, split further as needed). Do not implement all parts in one turn.

- [x] 06A: Add the current-profile 512-D cosine index definition and required tenant/app/metadata filter fields, without creating an index.
- [x] 06A: Add an explicitly configured read-only diagnostic, with offline definition output by default and unknown results when inspection is unavailable.
- [x] 06B: Add native backend retrieval using an existing query vector, tenant/app prefilters, canonical content checks, and deduplicated source references. API and LangChain tool exposure are later steps.
- [x] 06C: Add budgeted question embeddings and an authenticated private Lambda search API, shared quota accounting, a tenant minute limit, and bounded warm vector caching. No deployment or live inference.
- [x] 06D (UI slice): Add a pilot-gated Search reviews tab/page, explicit-submit app/question/rating/version controls, safe source references, loading/empty/error states, and a cookie-authenticated same-origin server proxy. No embeddings or vector operations run in Next.js. Hybrid retrieval and evaluation remain separate follow-up steps.
- [x] 06E (evaluation harness): Add 30 synthetic retrieval cases, offline Recall@6/Precision@6/MRR scoring, recorded-result scope checks, configuration/dataset fingerprints, NOT_RUN templates, and baseline comparison. No live runner or benchmark-quality claim. Keep hybrid search deferred until measured failures justify it.
- [x] 06F preparation: Add an explicitly enabled, database-guarded synthetic fixture/index/real-retrieval runner; verify read-only connection to owner-provided appalert_test.
- [x] 06F live pass: After owner updated model access, prepared appalert_test fixtures/index, verified ingestion coverage, and ran all 30 cases through real backend retrieval. Saved results; 27 positive cases have Recall@6/MRR@6 of 1, no evidence-policy violations, and the access denial passed.
- [x] 06F relevance refinement: Add a backend-owned configurable score floor, calibrated on saved vectors; cached-only real Atlas rerun now passes all fixture diagnostic targets with no new AI calls. Preserve the original failing baseline and do not claim independent quality validation.
- [ ] 06F remaining verification: Independently review labels/held-out relevance and verify browser/Firebase/deployed Lambda integration before production approval. Current score floor was tuned on the same small synthetic fixture. Owner requested minimal credit use: no further paid experiments in this pass.

- [ ] Verify actual tier/version, data/index size, search index availability, permissions, and network access before creating an index.
- [ ] Implement a small native-driver retrieval layer exposed to LangChain; do not add a vector-store wrapper without a demonstrated need.
- [ ] Create one vector index over evidence with 512-dimensional cosine vectors and tenant/app/source/profile/status/rating/category/date/version filters.
- [x] Put tenant and authorized app filters inside `$vectorSearch`; hydrate canonical records and recheck ownership, revisions, and deletion status (mocked-boundary tests; live Atlas verification pending).
- [x] Start with six final reviews, ANN candidate count 100, and deduplication by canonical review (quality tuning pending).
- [ ] Add ordinary-index lexical retrieval and application-side reciprocal-rank fusion for identifiers when needed; exact versions/errors use deterministic metadata filters.
- [ ] Show original review references, indexed coverage, and unavailable filters. Do not infer historical versions.
- [ ] Start with a 5,000-row global pilot ceiling; pause backfills at 70% DB capacity and optional evidence writes at 80%.

**Tests / acceptance:** Real Atlas staging query for “freezes after login”; metadata and adversarial tenant tests; retrieval Recall@6 target >= .85 on independently reviewed cases (the current API returns at most six reviews, so do not report its results as Recall@10); 100% ownership/revision correctness. The current 30-case seed labels are unreviewed and are not a production approval dataset. **Complexity:** Medium. **Rollback:** Disable semantic mode; preserve existing feed/filter behavior.

**06A record (2026-11-10):** [Index setup learning guide](docs/FEATURE_06A_VECTOR_INDEX_SETUP.md). Fourteen new tests; all 157 API tests, backend type checking, and offline definition output pass. No new packages, live database connection, index mutation, inference, deployment, API, or UI. Actual Atlas tier/space/slots remain unverified. Owner subsequently advanced to 06B; Feature 06 as a whole is not complete.

**06B record (2026-11-10):** [Backend retrieval learning guide](docs/FEATURE_06B_REVIEW_RETRIEVAL.md). `apps/api/src/libs/search/retrieve-reviews.ts` validates an existing vector/profile, derives tenant scope from the backend actor, checks requested apps, and rechecks live evidence, canonical content hashes, metadata, and current app ownership. Returns at most six original review references. Twenty-four new tests; all 181 API tests and backend type checking pass. Mocked database boundaries do not prove Atlas execution or retrieval quality. No query embedding, endpoint, UI, LangChain adapter, provider call, new dependency, deployment, or infrastructure change. Rollout flag defaults off. Next: 06C, budgeted query embedding and authenticated API.

**06C record (2026-11-10):** [Query embedding/API learning guide](docs/FEATURE_06C_SEARCH_API.md). `apps/api/src/libs/search/search-reviews.ts` and `apps/api/src/functions/searchReviews/` accept a question and authorized internal app IDs. Reuses the existing redaction/profile, native embedding adapter, atomic usage reservations, metadata-only LangSmith export, `ai_runs`, and 06B retrieval. Adds a ten-per-UTC-minute tenant gate in existing `ai_usage`, plus a five-minute/100-entry warm embedding cache. A shared preflight checks ownership before inference, and retrieval repeats access/current-content checks. Cache hits still count toward request limits; ambiguous provider failures retain reserved usage with no automatic paid retry. Search embeddings use a new backward-compatible `search.embedding` run operation. Thirty-six new tests bring the API total to 217 passing tests; TypeScript and placeholder-only Serverless packaging pass for all three Node 22 functions. Packaged search route requires the existing gateway key plus a verified Firebase session; rollout defaults off. No new package, paid call, live database access, index creation, or deployment. Existing Atlas index/readiness and quality remain unverified. Next: 06D UI via a server-side authenticated web proxy, then hybrid retrieval/evaluation as separate reviewable steps; do not expose the backend gateway key in browser code.

**06D UI record (2026-11-10):** [Search UI learning guide](docs/FEATURE_06D_SEARCH_UI.md). Adds `apps/web/src/app/dashboard/search/page.tsx`, `apps/web/src/components/dashboard/SemanticReviewSearch.tsx`, `apps/web/src/app/api/reviews/search/route.ts`, and browser-safe/server-only contracts/access helpers under `apps/web/src/lib/search/`. Reuses the existing dashboard user context, MUI, Firebase session verification, and backend URL/key. Both UI visibility and proxy access require the web pilot flag/owner allowlist; Lambda remains the authoritative app-ownership/quota boundary. The proxy checks same-origin POSTs, bounds bodies, forwards server-held credentials only to the configured backend with redirects disabled, and returns validated allowlisted fields/safe errors. No new packages or AI SDK imports in web. Forty-three new web tests pass; the existing focused baseline passes (217 API plus 107 web tests), totaling 367 tests across these checks. Production build passes with placeholder service values; the initial Google Fonts sandbox failure required approved network access. Private backend-key marker is absent from browser bundles. Standalone web `tsc` still reports 170 diagnostics in existing test files, with none in new/changed files; it is not claimed green. No live browser-to-Lambda/Atlas test, deployment, index mutation, or paid call. Rollback: disable the web flag to hide/deny access and the API flag to stop query embeddings. Next: 06E retrieval evaluation harness and a scoped decision on hybrid exact-keyword retrieval, with real Atlas verification still required before quality claims or rollout.

**06E record (2026-11-10):** [Retrieval evaluation learning guide](docs/FEATURE_06E_RETRIEVAL_EVALUATION.md). `apps/api/src/evaluation/retrieval-{dataset,score,cli}.ts` add 19 synthetic review records and 30 cases (27 relevant-evidence, two expected-empty, one expected-denial). `apps/api/src/libs/search/settings.ts` shares existing six-result/30-hit/100-candidate defaults with retrieval and report fingerprints; behavior is unchanged. `npm run eval:retrieval` is an offline oracle scoring smoke test, explicitly not an Atlas/model benchmark. Template/exported-ranking scoring and baseline comparison are local-file operations; files use dataset/settings hashes, strict schemas, bounded sizes, and non-overwriting output. Missing/error cases stay in denominators; foreign/app/filter/stale/deleted/unknown evidence fails diagnostic checks. Imported provenance is unverified and productionGateEligible stays false. Thirty new tests; all 247 API tests, API TypeScript checking, and actual smoke/template CLI commands pass. No dependency, web change, paid/model/Atlas call, database write, LangSmith export, deployment, or flag enablement. **Hybrid decision:** retain semantic retrieval plus exact metadata filters for now; add a bounded deterministic keyword path only after recorded identifier-query failures justify it. **Next 06F:** verify an explicitly configured staging Atlas deployment, review labels, prepare isolated corpus/results collection, then measure actual recall and tune candidates. Do not seed/mutate production data or claim live quality from the smoke report.

**06F record (2026-11-11, in progress):** [Real Atlas evaluation guide](docs/FEATURE_06F_LIVE_RETRIEVAL.md). Owner created `appalert_test` on the existing cluster with the existing credentials; a read-only connection succeeded. `apps/api/src/evaluation/retrieval-live.ts` adds explicit `--check`, `--prepare`, and `--run` modes, rejects other database names, refuses unrelated fixture data, bounds paid input tokens, caches embeddings, and uses the existing canonical retrieval service. Sixteen new tests; all 263 API tests and API TypeScript checking pass. The first 19-input embedding batch failed (`AI_PROVIDER_FAILED`); only test usage/history was written, with conservative uncertain usage. No synthetic reviews/evidence or test vector index was created. Non-inference model listing succeeded (200), but did not list `text-embedding-3-small`; direct model lookup returned 404. Owner must resolve model/project/key access locally before another paid attempt. No model switch, production DB/config modification, deployment, real vector query, or recall result. A future successful direct-service run still will not verify browser/Firebase/deployed Lambda integration, and synthetic labels remain pending human review.

**06F successful follow-up (2026-11-11):** Owner updated model access locally. Model metadata lookup succeeded (200); preparation created two synthetic users, 18 source reviews, 19 vector evidence rows, and a READY/queryable index only in `appalert_test`. Saved [real Atlas results](docs/benchmarks/FEATURE_06F_ATLAS_RESULT.json). All 30 cases completed; Recall@6=1 and MRR@6=1 across 27 labeled positive cases, Precision@6≈0.216 (fixed six-slot denominator), zero evidence-policy violations, denial accuracy=1, expected-empty accuracy=0.5. The unrelated Bluetooth query returned nearest reviews instead of abstaining, so diagnosticTargetsMet=false and productionGateEligible=false. Successful preparation/query batches used 198+175=373 provider-reported input tokens, estimated $0.00000746 at the configured rate; the earlier failed request's billing remains unknown/conservatively reserved. The final batch was capped at 1,500 input tokens (conservative bound 1,492). No automatic paid retries or tuning followed, respecting the owner's credit constraint. No production DB/config changes or deployment. Labels remain unreviewed; actual browser/Firebase/deployed Lambda integration is not covered by this direct-service run.

**06F score-filter refinement (2026-11-11):** [Learning guide](docs/FEATURE_06F_SCORE_FILTER.md), [calibration evidence](docs/benchmarks/FEATURE_06F_SCORE_CALIBRATION.json), and [cached-only Atlas result](docs/benchmarks/FEATURE_06F_SCORE_FLOOR_RESULT.json). Saved-vector analysis found minimum labeled relevant Atlas-cosine score 0.711118 and maximum unrelated-question score 0.663142; selected a configurable pilot default 0.69 (`AI_SEARCH_MIN_SCORE`, finite 0..1, server-only). `retrieve-reviews.ts` drops lower-scoring candidates before source hydration while retaining all tenant/app/current-source checks. `search-reviews.ts` rejects invalid configuration before paid embedding work. Empty UI wording now says no sufficiently relevant reviews were found. Retrieval settings/fingerprints include the floor/revision; old no-cutoff baseline files still validate. The new `--cached-only` run refuses missing embeddings before any reservation/provider call and needs no paid token budget. Verified with the provider key blank: all 30 cases completed, Recall@6=1, MRR@6=1, expected-empty accuracy=1, denial accuracy=1, zero evidence-policy violations, diagnosticTargetsMet=true, productionGateEligible=false. No new AI calls/tokens; test DB reads only. Sixteen new tests bring API tests to 279 passing; API TypeScript, 14 focused UI tests, and placeholder Node 22 packaging pass. No production connection/config changes, deployment, new index, or model change. This is calibration-set performance, not independent validation or a universal threshold. Rollback: backend floor 0 restores previous nearest-neighbor behavior on an authorized rollout.

## Feature 07 — Document ingestion and embeddings

**Purpose / learning:** Follow a binary upload through extraction, chunking, indexing, revision activation, and deletion.

**Dependencies:** Feature 06. **Affected areas:** Private object storage, `knowledge_documents`, ingestion Lambda, evidence, upload UI.

**Small-step delivery:** 07A metadata/file-policy/quota foundation; 07B verified private storage plus authenticated upload/completion/cancellation and abandoned-reservation cleanup; 07C bounded extraction/chunking; 07D document embeddings, retrieval/deletion/reindex lifecycle and minimal UI/demo (split further if needed). Do not implement all slices at once. Existing Feature 06 synthetic calibration is not independent production approval.

**07D delivery slices:** 07D1 document embedding batches/cache/budgets and safe progress/cleanup; 07D2 Atlas document retrieval with source hydration and access checks; 07D3 controlled recovery/reindex and migration lifecycle; 07D4 minimal upload/status/search UI and a tiny budgeted staging demo. These are separate steps; no automatic paid recovery or RAG answer generation is included in 07D1.

- [x] 07A: Add strict PDF/TXT/Markdown metadata policy, preliminary byte-envelope checks, tenant/app-owned pending drafts, atomic count/byte quota reservations, and retry-safe cancellation. No actual upload/API/storage/provider integration yet.
- [x] 07B code: Add authenticated private API routes for upload initiation/completion/listing/cancellation; bounded checksum-verified S3 reads and separate create-only verified objects; existing-schedule cleanup/reconciliation; dedicated-bucket/IAM template prepared and syntax-validated with AWS.
- [x] 07B storage setup: Following owner approval, created the dedicated dev bucket/policy in the existing AWS account, saved outputs to ignored local configuration, and passed 13 real S3 adapter/protocol checks with a 56-byte synthetic document. All test objects were removed. No application API/Lambda deployment or model calls.
- [ ] 07B application rollout gate: Deploy/configure the application's scoped execution role with separate authorization, verify real MongoDB admission/cancellation and authenticated API/browser integration, then enable owner pilot flags. Both flags remain off; production deployment and data remain unchanged.
- [x] 07C local implementation: Bounded worker extraction for text PDFs/TXT/Markdown, LangChain splitting with page/heading references, atomic chunk-set publication, retry/cancellation fences and derived-text cleanup. Independent extraction flag defaults off; application rollout/live MongoDB checks remain pending.
- [x] 07D1 local implementation: Scoped document vector persistence, redacted/versioned inputs, cache/dedup, one bounded embedding batch per schedule, shared quotas/storage guard, progress states and safe telemetry. New flag defaults off; all provider tests mocked. Document search/reindex/UI and staging rollout remain pending.
- [x] 07D2 local implementation: Atlas document index definition/readiness checks, scoped vector retrieval, live source/cancellation/revision/hash checks, structured citations and a private search route in the existing Lambda. Shared query budgets/cache retained. No actual index creation or live relevance/staging approval; search flag defaults off.
- [x] 07D3 local implementation: Explicit owner retry/resume/current-chunk reindex requests, cache-only recovery by default with separate paid-call permission, atomic intent/audit history, version/lease fences, and preserved same-source publication during reindexing. Recovery flag defaults off. Same-ID source replacement and incompatible-model migration are outside this slice; use a separately uploaded replacement document for now.
- [x] 07D4 UI local implementation: Owner-gated Documents dashboard, validated thin authenticated proxies, direct checked S3 upload, manual status refresh, confirmed removal/recovery, explicit unchecked paid-call choice and safe cited search passages. Web flag defaults off; no live infrastructure/configuration or provider call.
- [x] 07D5 preparation: Saved a tiny offline demo manifest (102-byte Markdown, one chunk, proposed two provider attempts / 256 input tokens, conservative bound 152) and read-only isolated MongoDB/S3 metadata checker. Test database connection and bucket safeguards passed; document index missing, localhost CORS not allowed, storage allocation/headroom unconfirmed. No live execution mode, provider call or external write.
- [x] 07D6 setup preparation: Prepared default-off exact localhost origin in the dev storage template and an explicitly guarded test-database-only index setup command. Offline plan saved; AWS template validation passed before the subsequent approval/application recorded below.
- [x] 07D6 approved external setup: Owner confirmed Free/M0 and approved proceeding. Cluster-wide application metadata inventory confirmed one Search index and about 1.9 MB data/ordinary indexes before the change. Created only the empty test document vector collection/index, applied the dev localhost CORS change after inspecting unchanged dependent policy bodies, and verified READY/UPDATE_COMPLETE plus all five read-only readiness checks. No AI calls, app deployment, tier upgrade, fixture upload or ignored config change. Full demo gates remain separate.
- [ ] Document staging/demo gate: Prepare a tiny isolated, explicitly budgeted end-to-end run; authorize any necessary dev deployment/index/CORS changes separately; verify real browser upload, scoped runtime/database behavior, Atlas relevance/citations and deletion before enabling the owner pilot. UI implementation alone is not rollout approval.

- [x] Inspect existing storage and prepare/create one dedicated private dev S3 bucket in the existing account, with owner approval. Production rollout remains separate.
- [ ] Add owner/app-scoped upload creation, completion, listing, deletion, and reindex operations in Lambda-backed APIs.
- [ ] Validate signatures and object metadata, not only extension/MIME. Five-minute presigned uploads; maximum 5 MB, 100 PDF pages, 100,000 extracted tokens, and 300 chunks.
- [x] Local MVP parser accepts text PDFs, UTF-8 text, and Markdown; rejects encrypted/textless/malformed PDFs. No OCR or arbitrary URL imports. Representative staging corpus validation remains pending.
- [x] Extract in bounded worker threads: 20-second termination, heap limits, 100 pages, 100,000 UTF-8 text bytes (stricter than the planned token ceiling), 300 chunks. LangChain chunks use 2,000 bytes / 300-byte overlap, approximately 500/75 English tokens, with page/heading references. Threads are not an OS sandbox.
- [ ] Pilot limit: 20 active documents / 50 MB binaries per tenant, configurable after measurement.
- [ ] Activate a new revision only after indexing succeeds; revalidate source revision during retrieval.
- [ ] Revoke deleted content immediately, then clean binaries/vectors/dependent run state within 24 hours; remove abandoned uploads after 24 hours.

**Security / tests:** Cross-owner completion/deletion, spoofed files, hostile PDFs, oversized extraction, stale vectors, interrupted reindexing, safe Markdown rendering, no public bucket access.

**Acceptance:** Each supported format produces citeable chunks; deleted documents cannot be retrieved even before Search catches up. **Complexity:** Medium/high. **Rollback:** Disable uploads and retrieval independently; retain authorized source data unless deletion requested.

**07A record (2026-11-11):** [Document foundation learning guide](docs/FEATURE_07A_DOCUMENT_FOUNDATION.md). Repository audit found only the API deployment bucket and Firebase client Storage initialization; no verified private product-upload implementation, policy, lifecycle, or storage rules. No cloud resource was reused or created. New `apps/api/src/libs/documents/{policy,drafts}.ts` and `apps/api/src/libs/models/knowledge-document.ts` add strict metadata/byte-envelope checks, `knowledge_documents` pending/cancelled records, and single-record tenant quota admission (20 document reservations / 50 MiB, 5 MiB per file). The actor's verified UID resolves to MongoDB tenant ID; requested apps must be owned. Caller tenant/state/object-key overrides are rejected. Cancellation conditionally transitions pending state and releases only its own reservation once; uncertain creation keeps conservative quota. Draft expiry is metadata, not an automatic cleanup/TTL claim. Abandoned/orphan reconciliation, real MongoDB concurrency testing, object storage, actual APIs, completion integrity, and upload rate limits are mandatory before exposing this publicly in 07B. Thirty-seven new tests; all 316 API tests and API TypeScript checking pass. Boundary tests mock DB updates and are not live concurrency proof. No new package, binary MongoDB storage, S3/Firebase mutation, live database write, provider call, web change, deployment, or public endpoint. `DOCUMENT_UPLOADS_ENABLED=false`; not injected into Lambda until wiring. PDF checks are preliminary signature/trailer checks, not parsing, page/encryption checks, OCR, or malware scanning; documents cannot become ready in this slice. Rollback: keep the draft feature disabled; existing reviews/search contracts are unchanged.

**07B record (2026-11-11, locally implemented):** [Private upload learning guide](docs/FEATURE_07B_PRIVATE_S3_UPLOADS.md). Owner selected preparation of a dedicated private bucket. Read-only AWS inventory succeeded; no existing project document bucket was verified. Added `apps/api/src/libs/documents/{storage,uploads,cleanup}.ts`, `apps/api/src/functions/documents/`, and `apps/api/infra/document-storage.yml`. Presigned PUT grants bind exact length/type/SHA256, expire within five minutes, and require create-only writes. Completion bounded-reads/checks actual bytes/envelope, writes a separate immutable verified object, and marks `uploaded_unverified` (not retrieval-ready). Scope rechecks and completion/cancellation leases prevent publishing a cancelled file. Metadata listing/cancellation remain authorized even when new uploads are disabled. Quota remains held while grants/in-flight uploads might exist; the existing two-hour scheduler cleans expired/cancelled/failed attempts after a one-hour grace, reconciles confirmed-absent document reservations after 24h, and prunes old rate windows/cancelled metadata. One-day S3 upload-prefix lifecycle is a late-orphan backstop, not an exact 24h deletion guarantee. Ten requests per tenant per fixed minute for initiation/completion; existing 20-document/50-MiB quotas retained. Added two direct AWS SDK packages pinned at 3.1037.0; lockfile changes are AWS/Smithy/XML dependency resolution/hoisting, with no other direct app dependency upgrades. Forty-five new tests; all 361 API tests, API TypeScript, 136 focused web regression tests, dependency inventory, and placeholder Node 22 packaging pass. AWS CloudFormation ValidateTemplate passed (CAPABILITY_IAM), without creating resources. Four private document routes/four Node 22 Lambdas are packaged; conditional S3 execution role is limited to document/scheduler functions. No actual bucket/policy/role creation, deployment, live S3 upload, live MongoDB write, UI, extraction, embeddings, or model call. Both document flags default off. Bucket/IAM creation plus real staging checks remain pending explicit approval; next implementation slice is bounded extraction/chunking (07C), with storage rollout tracked separately.

**07B dev storage follow-up (2026-11-11):** Owner approved the next storage action after the concrete template was prepared. CloudFormation stack `appreviewquest-document-storage-dev` reached CREATE_COMPLETE in us-east-1, creating the private bucket, bucket policy, and scoped managed access policy. No existing bucket was modified, and no application Lambda/role was deployed. Saved the four outputs only in ignored `apps/api/.env`; verified DB_URI, OPENAI_API_KEY, and upload/cleanup flags were unchanged (both flags off). Added the explicitly enabled dev-only `documents:storage-smoke` CLI and two guard tests. All 363 API tests and backend TypeScript checks pass. [Real S3 smoke report](docs/benchmarks/FEATURE_07B_STORAGE_SMOKE.json): 13 checks passed using a 56-byte synthetic file, covering real safeguards, CORS preflight, signed upload, bounded/checksummed reads, overwrite rejection, bad checksum rejection, protected-copy creation/retry, anonymous access denial, and deletion confirmed for all three test keys. The test used the operator AWS identity, not a deployed Lambda role; Firebase/MongoDB quota/browser end-to-end paths remain unverified. No AI calls or live MongoDB writes. Resource identifiers stay out of the committed report. Next implementation slice: 07C bounded extraction/chunking; application deployment stays a separate authorized rollout action.

**07C record (2026-11-11, locally implemented):** [Extraction learning guide](docs/FEATURE_07C_DOCUMENT_EXTRACTION.md). Added `apps/api/src/libs/documents/{extraction-contract,extract-worker,extraction,ingestion}.ts` and the worker build script. Pinned Node 22-compatible `unpdf@1.9.1` and `@langchain/textsplitters@1.0.2`; retained existing model/provider packages. A separate thread receives no environment credentials, disables outbound network APIs, parses PDF pages sequentially without rendering/OCR, and performs Unicode-safe recursive splitting. Safe output schema, hashes and extraction profile version support later embedding migrations. Added tenant/app-owned `knowledge_chunk_sets` (one bounded atomic result per lease) and additive `extracting/chunked/extraction_failed` states; publication requires the still-active, unexpired lease. Current owner/app authorization constrains candidates and is rechecked. Existing scheduler handles at most two files per run behind default-off `DOCUMENT_EXTRACTION_ENABLED`, preserving time for reviews. Transient I/O failures and abandoned leases can retry, with three claims maximum enforced in the atomic claim filter; deterministic parser errors stop. Cancelled results cannot publish; cleanup deletes derived sets before quota release and rotates old unpublished-set checks. Twenty-seven new tests bring API tests to 390 passing; backend TypeScript and placeholder Node 22 packaging pass. Worker assets are present in all four Lambda ZIPs; extracted scheduler assets execute locally. Real parser fixtures cover PDF page citations/encryption/malformed/textless/page limits, Markdown, multibyte Unicode, hashes and byte/chunk limits; boundary tests cover timeout, authorization, cancellation, retries and cleanup. No paid AI call, live database write, application deployment, new cloud resource, UI, document embedding, vector index or document RAG. Rollout/live MongoDB concurrency remains a separate gate. `chunked` means parsed, not indexed or retrieval-ready. Next: 07D document embeddings/retrieval in small slices.

**07D1 record (2026-11-11, locally implemented):** [Document embedding learning guide](docs/FEATURE_07D1_DOCUMENT_EMBEDDINGS.md). Added `apps/api/src/libs/documents/embeddings.ts` and additive `knowledge_vectors`/embedding-progress schema fields in `models/knowledge-document.ts`. Existing review adapter/model/dimensions are retained; document-specific redacted-input hashes/profile support future migrations without changing review identities. One scheduled batch handles at most 12 chunk rows / 25,000 conservative input tokens, deduplicates identical input within the batch, reuses valid tenant/app/profile-scoped cached vectors, and recognizes completed chunk identities. Reuses shared usage reservation/actual settlement, DB storage guard and 5,000 evidence-slot cap. Independent `AI_DOCUMENT_EMBEDDINGS_ENABLED=false` plus shared embedding flag, explicit budgets, owner allowlist and capacity allocation are required. Leases/source revision/hash/chunk-set fences and current ownership checks protect spending/persistence; cancellation revokes embedding leases. Pre-call failures defer with backoff, while potentially billed/expired calling attempts become uncertain without automatic paid replay. Parent remains `chunked`; `embeddingStatus=embedded` means vectors prepared, not searchable. Cleanup removes vectors before quota release and rotates old orphan checks. Document listings expose optional safe embedding status. Extended metadata-only observation/history with `document.embedding`, chunk counts and document profile; no content/vectors enter traces/history. Twenty-five new tests; all 415 API tests, backend TypeScript, diff whitespace checks and placeholder packaging pass. Four Node 22 packages retain extraction assets and keep embedding enablement off. No new dependencies, live provider/DB/S3 call, application deployment, new cloud service, document vector index, retrieval endpoint, recovery/reindex API or UI. Rollback is the separate document embedding switch. Next: 07D2 secure document vector retrieval/index preparation; explicit recovery and minimal UI follow as separate slices.

**07D2 record (2026-11-11, locally implemented):** [Document search learning guide](docs/FEATURE_07D2_DOCUMENT_SEARCH.md). Added `apps/api/src/libs/search/{document-vector-index,retrieve-documents,search-documents}.ts` and read-only/offline `src/evaluation/document-vector-setup-cli.ts`. The proposed cosine index covers 512-dimensional vectors and tenant/app/profile/document prefilters; no index was created. The question service authorizes before spending, skips embedding when no completed documents exist, and requires a matching queryable READY index before paid work. Retrieval restricts ANN candidates to live completed documents; returns at most four chunks from thirty hits / one hundred candidates; revalidates vector/source identity, tenant/app, chunk-set pointer, revisions/profiles/content/input hashes and current cancellation/ownership. Structured citations contain document/revision/chunk/page/heading references, without S3 grants or vectors. Added independently default-off `AI_DOCUMENT_SEARCH_ENABLED` and server-only `AI_DOCUMENT_SEARCH_MIN_SCORE=0.7`; the floor is an uncalibrated document pilot default, not validated by review calibration. Extracted existing review query logic into `query-embedding.ts`; preserved the review contract and shared monthly budgets/minute cap while separating warm cache namespaces and caching vectors only. Added private `POST /search-documents` to the existing authenticated search Lambda; still four Node 22 functions. Fifty new tests; all 465 API tests, backend TypeScript, offline index-definition CLI, whitespace check and placeholder packaging pass. Packaged private POST route, disabled flag, runtimes and retained worker assets verified. Current MongoDB index/filter API checked against official documentation linked in the guide. No dependency additions, live database/S3/provider calls, index mutation, application deployment, UI or RAG answer generation. Real document retrieval quality, actual index/tier/slot readiness and staging concurrency remain rollout gates. Next: 07D3 controlled recovery/reindex; UI/demo remains a later small slice.

**07D3 record (2026-11-11, locally implemented):** [Recovery/reindex learning guide](docs/FEATURE_07D3_DOCUMENT_RECOVERY.md). Added `apps/api/src/libs/documents/{recovery,processing-policy}.ts` and additive parent processing/publication/control-history fields. Private `POST /documents/{documentId}/process` in the existing documents Lambda supports failed/expired extraction retry, embedding resume and current-chunk reindex. Strict requests include a UUID/idempotency key, expected processing version and default-false `allowPaidEmbeddingCalls`; no caller tenant/model/profile/object key is accepted. Recovery queues intent only, defaults to cache-only worker execution, saves usable cached vectors and pauses missing work at `approval_required`. Explicit paid permission still obeys existing flags, usage quotas and storage guards; uncertain reservations are not refunded or erased. Owner/app/flag rechecks, active-lease rejection, token/version CAS fencing and cancellation prevent stale work from claiming/publishing. One request per document per minute plus shared tenant admission; at most 100 bounded control events per parent, preserving all admitted approval records until parent retention expires. Intent, paid decision, actor hash, prior reservation reference and state change commit atomically in that parent. Reindex validates saved vector values/model/dimensions/version/hashes and repairs only incomplete/invalid current-source rows using valid cache or authorized paid results. A separate `activeEmbeddingProfileId` preserves same-source published evidence during pending/paused reindexing; initial partial sources remain hidden, legacy completed rows remain supported, and new publication occurs after all vector rows are persisted (not a guarantee of immediate Atlas indexing). Listings expose generation/cache-only/publication metadata. Thirty-three new tests; all 498 API tests, backend TypeScript, diff whitespace checks and placeholder packaging pass. Four Node 22 Lambdas retained; private processing POST route, default-off recovery flag and extraction assets verified. No dependency additions, live DB/S3/provider call, application deployment, infrastructure mutation or frontend change. Same-ID source replacement/rechunking and incompatible-model zero-downtime migration remain outside this slice; upload a separate replacement source for now. Rollback: disable recovery; independently disable background flags to stop already queued work. Next: 07D4 minimal document UI; real staging concurrency/permissions and a tiny explicitly budgeted end-to-end demo remain rollout gates.

**07D4 UI record (2026-11-11, locally implemented):** [Document UI learning guide](docs/FEATURE_07D4_DOCUMENT_UI.md). Added `apps/web/src/components/dashboard/ProductDocuments.tsx`, gated `/dashboard/documents` and `src/lib/documents/{access,contract,client,proxy}.ts`, with the fixed-operation `/api/documents/[[...segments]]` dispatcher. The owner pilot supports app selection, local bounded file hashing, direct private S3 PUT/completion, manual status refresh, unfinished-upload completion, confirmed removal, cache-only/default recovery with explicit paid-call choice, and cited document search passages. Heavy processing stays in existing Lambdas; Next forwards JSON metadata only. Proxy verifies the revocation-checked Firebase session, exact mutation origin, server flags, bounded input/output and field/path allowlists; gateway/session credentials go only to the fixed backend. Upload grants are checked against the exact configured bucket/region/owner, expected app/document path, size/checksum/headers/expiry; S3 requests omit cookies/session/key and refuse redirects. Browser contracts strip vectors, raw upstream fields and arbitrary source links. UI preserves idempotency/approval on retries, discards old account/app responses, escapes source text and uses manual refresh rather than polling or search-as-you-type. Explicit navigation values handle Documents enabled while review search is hidden. Added default-off `DOCUMENTS_UI_ENABLED` and action/bucket fields only to example/test configuration; ignored credentials/configuration unchanged. Twenty-six new web tests; 69 focused document/review-search tests pass, including accessibility. Existing baseline also passes: 498 API tests and 136 focused web regression tests (the web groups overlap; not a distinct combined count). Production web source typechecks using a temporary source-only config. Full web TypeScript remains blocked by the same 170 pre-existing legacy test-file errors, with no diagnostics in new/changed feature files; no full green production build is claimed. No dependency, backend, infrastructure, live S3/MongoDB/provider, deployment or feature-enablement change. Actual browser/IAM/MongoDB/Atlas behavior and relevance remain staging gates. Existing bucket CORS uses its configured website origin; a different staging/localhost origin needs separate reviewed configuration. Next: prepare a tiny isolated staging/demo with strict explicit AI budget and obtain any necessary deployment/index/CORS authorization before external changes.

**07D5 preparation record (2026-11-11):** [Staging preparation guide](docs/FEATURE_07D5_STAGING_PREPARATION.md), [offline plan](docs/benchmarks/FEATURE_07D5_STAGING_PLAN.json), [real read-only preflight](docs/benchmarks/FEATURE_07D5_PREFLIGHT.json). Added `apps/api/src/evaluation/document-staging.ts` plus guarded plan/check scripts and example/test configuration. Offline planning validates the fixed document/query input budget; the actual local parser/splitter proves one citeable chunk. Read-only mode requires an explicitly enabled URI selecting `appalert_test`, overrides the named connection's database, disables auto-creation/indexing, restricts the bucket to the dedicated dev naming pattern, reads DB metadata and S3 GET configuration only, and emits credential/resource-identifier-free reports. Reports are exclusive-created with mode 0600. No fallback to DB_URI, live/AI mode, fixture writes, index creation, uploads, deployment or cleanup. Real check used the existing credentials with explicit test-database selection and process-local blank OpenAI/LangSmith keys; ignored config and application flags unchanged. Confirmed database access and bucket safeguards, missing document index and inspected-but-denied localhost CORS; storage allocation/headroom remains unknown. Preflight success is not equated to live demo readiness. Five new tests; all 503 API tests, backend TypeScript and diff whitespace checks pass. Proposed two-attempt/256-token live limits still require durable run-specific enforcement before any paid execution; no such live runner was claimed or enabled. Next work is concrete staging index/CORS/deployment/budget preparation with separate authorization before external mutations or paid execution. Do not repoint customer-facing functions or disturb existing evaluation fixtures.

**07D6 setup preparation record (2026-11-11):** [Learning/review guide](docs/FEATURE_07D6_STAGING_SETUP.md), [concrete setup plan](docs/benchmarks/FEATURE_07D6_SETUP_PLAN.json), [template validation evidence](docs/benchmarks/FEATURE_07D6_VALIDATION.json). Added `apps/api/src/evaluation/document-staging-setup.ts` with offline plan and guarded `--apply-index --out` modes; the latter was not executed. Approval/capacity flags default false and require the existing explicitly isolated staging connection plus positive operator allocation. Before writes, native metadata checks enforce database identity and 70%-allocation headroom. Only the fixed empty `appalert_test.knowledge_vectors` collection/index can be created; matching indexes are left alone, mismatches/nonempty unreviewed data are refused, retries disabled and ambiguous submission tracked without drop/replace/rollback. Added `EnableLocalhostUploads=false` to the existing storage template; only dev plus explicit true adds `http://localhost:8000` while retaining the existing origin. Same three resources and private/SSE/ownership/create-only/lifecycle/IAM protections retained. Nine new tests; all 512 API tests, backend TypeScript, diff whitespace checks and real AWS ValidateTemplate pass. Validation acknowledges existing CAPABILITY_IAM and does not create a change set or update resources. No live index/collection creation, CORS update, API deployment, provider call, ignored config change or new dependency. Actual tier/index slots/storage allocation remain unconfirmed; obtain approval for the concrete external changes before applying. Separate isolated deployment, staging identity/app and durable per-demo AI enforcement remain gates after this configuration is applied.

**07D6 approved application record (2026-11-11):** [Applied-state evidence](docs/benchmarks/FEATURE_07D6_APPLIED.json). Owner confirmed M0 and approved the proposed next actions. Read-only inventory with full database enumeration inspected two application databases/eleven collections: 1,921,008 data/ordinary-index bytes and one Search index before creation; current official Free limits checked. Used a conservative 16,777,216-byte allocation only in the setup/check subprocess, with blank OpenAI/LangSmith keys and no ignored env changes. Guarded setup created empty `appalert_test.knowledge_vectors` and submitted the fixed 512-dimensional document index, later confirmed READY/matching. Existing review indexes/customer data untouched. The dev storage change set listed the bucket CORS direct change plus two dynamic policy dependencies via bucket ARN. Deployed-vs-source comparison proved both policy bodies and all non-CORS bucket properties identical; review confirmed zero replacements/additions/removals before execution. Stack reached UPDATE_COMPLETE, preserving resource outputs and existing website origin while enabling exact localhost:8000. Post-apply read-only checks passed test DB access, below-70%-allocation headroom, matching READY index, bucket safeguards and planned-origin CORS. No actual document embeddings/retrieval, fixture upload, Lambda/API/web deployment, source replacement or paid tier change. Existing 512-test implementation baseline retained; no code changes warranted another test run. Next: isolated runtime/session and durable per-demo budget preparation before any approved bounded live AI demo.

**07D7 demo-budget preparation (2026-11-12):** [Learning guide](docs/FEATURE_07D7_DEMO_BUDGET.md). Added `apps/api/src/evaluation/document-demo-budget.ts`, an internal native-MongoDB budget primitive pinned to `appalert_test.document_demo_runs`. A trusted operator-approved run ID binds tenant/app/actor hash, embedding profile and an expiry of at most one hour. Idempotent open cannot reset counters or renew/rebind approval. Atomic conditional admission records each fixed document/query stage before invoking a callback, caps two attempts and 256 conservative input tokens cumulatively, requires document success before query, and forbids changed fixture inputs. Uncertain admission/completion/provider failures consume allowance without paid replay/refund. Stores metadata only; no automatic deletion that could recreate the same run. Ten tests cover restarts, simulated concurrency, scope/expiry, ceilings, changed input and uncertain outcomes. All 522 API tests / 47 suites and backend TypeScript pass. MongoDB concurrency is simulated, not live-verified. No live database write, provider call, infrastructure/config change, deployment or dependency addition. This is not yet wired to document APIs/scheduler or a live runner; it does not limit those paths by itself. Next: isolated local runtime/session and provider-boundary integration preserving existing authorization/monthly quotas, then concrete demo review before paid execution. Keep unrelated jobs off and do not automatically generate replacement approval IDs.

**07D8 local service wiring (2026-11-12):** [Learning guide](docs/FEATURE_07D8_DEMO_RUNTIME.md). Added `apps/api/src/evaluation/document-demo-runtime.ts`, an internal adapter that requires an already-connected dedicated development process targeting `appalert_test`, explicit local opt-in, a verified actor matching the approval hash, and an owned, chunked document matching the exact synthetic source SHA-256. Approval now durably binds the document ID. The adapter rejects Lambda execution, unsafe background/review/trace flags and changed connections/scopes, rechecking ownership before provider entry. It calls the existing embedding/search services with a guarded single-input provider; search gained internal optional provider injection through `searchDocuments` and `embedSearchQuery`, preserving existing default calls and JSON contracts. Authorization, feature gates, monthly quotas, tracing controls, storage checks, settlement and retrieval remain in the real services. Completed cached documents can be acknowledged without a paid attempt, while calling/uncertain stages cannot be overwritten or unblocked. No fallback or automatic paid retry after denial. Added 27 tests; all 549 API tests / 49 suites, backend TypeScript and diff checks pass. Business/runtime and DB/provider boundaries are mocked; no live MongoDB concurrency/browser/Atlas proof. No actual provider call, live data/infrastructure/configuration change, new dependency, scheduler, server launch or deployment. The adapter does not connect/authenticate/create fixtures and is not wired into ordinary endpoints. Next: authenticated local launcher with explicit isolated connection, scoped fixture preparation and no general scheduler; review the concrete demo before paid execution.

**07D9 authenticated setup launcher (2026-11-12):** [Learning guide](docs/FEATURE_07D9_AUTHENTICATED_SETUP.md). Added `apps/api/src/evaluation/document-demo-launcher.ts` and root/API `documents:demo-setup` commands. Offline `--plan` works without external activity. Optional `--prepare --session-file /absolute/private/file --out /absolute/new/report` requires explicit local fixture opt-in, development/non-Lambda context, staging URI and positive allocation. Reads only an owner-private regular non-symlink session file, verifies the existing revocation-checked Firebase session before MongoDB connection, pins `appalert_test`, disables automatic index/collection initialization and driver retries, and refuses an existing process connection. Native setup checks metadata headroom and inserts at most one marked synthetic user with one embedded synthetic app; stable hashed IDs allow reuse without edits. Collisions/unrelated or modified identities stop; uncertain insert outcomes never automatically retry/delete. Output is exclusive-created 0600 and contains no session/raw UID/email/URI/key; no run ID, approval or budget reset is issued. Eleven new mocked/local tests; all 560 API tests / 50 suites, backend TypeScript and offline command pass. No real session read, live authentication/fixture writes, upload, AI call, new dependency, infrastructure/config change, server or deployment. Review evaluation's fixture-only refusal remains intact: remove this exact demo fixture only after its scoped dependent cleanup before rerunning review evaluations. This command does not yet launch the browser/server or invoke 07D8. Next: browser authentication bridge and scoped upload/extraction/cleanup, then reviewed fixture preparation and separately bounded live AI execution.

**07D10 browser upload/extraction demo (2026-11-12):** [Learning guide](docs/FEATURE_07D10_BROWSER_UPLOAD_DEMO.md). Added a default-off development-only `/document-demo` page and `/api/document-demo` bridge with a setup-only backend bound to `127.0.0.1:4319` (`documents:demo-browser -- --serve`). Browser Google login creates a separate one-hour, path-scoped HttpOnly SameSite cookie through fresh/revocation-checked Firebase verification, avoiding the existing normal login route's app/user/streak writes; existing authorized local sessions can also be verified. Next forwards only bounded JSON/session/private local bridge key to a fixed loopback destination and validates typed/allowlisted outputs and exact configured S3 grants. Backend independently verifies sessions/owner allowlist, exact host/origin/key, isolated connection and synthetic scope; all AI flags must be false and provider keys empty. Serializes operations, offers one fixed sample upload per app (existing unfinished/cancelled drafts prevent another), reuses upload/completion/cancellation services, and invokes bounded extraction with exact tenant/app/document filters added alongside existing owner checks. Binary bytes go directly from browser to private S3 without app credentials. No model/search/scheduler endpoint, polling or automatic retry. Nine new API and eleven new web tests; all 569 API tests / 51 suites and 35 focused document web tests / 6 suites pass, along with API and production web source TypeScript and diff checks. Boundaries are mocked: no real browser/auth/S3/Atlas proof. No actual server launch, live user/document writes/upload, AI call, deployment, ignored env change, new dependency or cloud resource. Cancellation revokes use but does not immediately delete storage; exact-scope cleanup remains required before live preparation, with general cleanup disabled. Paid 07D8 adapter remains separate/unmounted. Next: scoped cleanup and coordinated local launch, then AI-free browser validation before any reviewed bounded paid demo.

**07D11 scoped demo cleanup (2026-11-12):** [Learning guide](docs/FEATURE_07D11_SCOPED_DEMO_CLEANUP.md). Added `apps/api/src/evaluation/document-demo-cleanup.ts` behind the existing local verified-session/owner/policy guards, with confirmed browser cleanup and setup-only identity retirement. Pins `appalert_test`, exact marked synthetic identity and fixed sample metadata/checksum/revision; refuses foreign scope, unexpected business data/documents/derived data and nonempty quotas. Requires cancellation plus upload expiry and the existing one-hour grace before deletion; waiting returns a timestamp with no deletion. Claims a scoped cleanup lease, validates dev bucket safeguards/stored keys, deletes exactly two S3 objects and tenant/app/document-filtered derivatives, confirms absence, conditionally releases only that reservation, and removes only empty fixture quota/windows and the exact synthetic user. Retains cancelled metadata tombstone plus all AI usage/run/budget records. Failures remain inspectable; replay does not refund twice or reset paid allowance. Setup-only cleanup refuses any document/dependency. Nine new API and two new web tests; all 578 API tests / 52 suites, focused web cleanup regressions, API and production web source TypeScript pass. No live delete, fixture creation, authentication, upload, model call, infrastructure/dependency/ignored-env change, server launch or deployment. Static local config check found web Firebase credentials and API bucket fields available, API Firebase credential absent, both owner allowlists empty and web bucket fields absent; neither local port was listening. Existing web credential/bucket fields can be supplied only to isolated server processes without printing secrets or editing .env. Asked for the demo login email because an authorized owner cannot be inferred. Next: resolve selected account, prepare coordinated local configuration and perform the AI-free browser check; paid execution remains separate.

**07D12 local launch / authentication handoff (2026-11-12, in progress):** [Launch evidence](docs/benchmarks/FEATURE_07D12_LOCAL_LAUNCH.json). Owner supplied the demo login email. Existing web Firebase service-account configuration resolved a verified enabled Google-provider account through a read-only lookup. Prepared owner-scoped API/web process environments in an owner-private temporary directory, reusing API private-bucket configuration, pinning both to `appalert_test`, blanking model/trace keys, disabling AI/review/general cleanup and preserving all saved .env files. Both local servers started after sandbox network/listen escalation; backend connected to Atlas and web page was visibly verified at localhost:8000/document-demo. No fixture write/upload/model call performed. Google popup remained pending with no login window observed in the in-app browser; asked owner to complete sign-in in their usual browser. Found and fixed UI timeout: external popup promises are raced against cancellation so a stalled sign-in cannot keep controls disabled indefinitely; added regression test. Fourteen focused web tests and production web source TypeScript pass; unchanged API baseline remains 578. Live end-to-end test is NOT complete. Waiting for user sign-in; then synthetic app preparation, fixed sample upload, explicit extraction and scoped cancellation/cleanup remain. No production/resource/tier/dependency change or paid execution. Private process configs/logs remain outside Git and should be removed after shutdown; local servers remain running for the handoff.

**07D12 sign-in follow-up:** Owner reported successful sign-in in their usual browser. Available automation remains limited to the in-app browser, whose setup request correctly returned 401 because it does not share that session. No credential extraction or authentication bypass attempted. Asked owner to click the three explicit preparation/upload/extraction buttons in the signed-in page. A read-only scoped Atlas inspection still found no synthetic identity/document/vector/run records at inspection time, confirming no fixture write or model call was performed by this follow-up. Awaiting the browser action result before asserting end-to-end success.








## Feature 08 — Ask Your Reviews

**Purpose / learning:** Build RAG and distinguish evidence-grounded interpretation from exact database statistics.

**Dependencies:** Feature 07. **Affected areas:** Reusable retrieval/statistics service, assistant Lambda, lightweight web proxy/UI, `ai_runs`.

- [x] Enqueue assistant requests and return 202/run ID; bounded browser polling; dedicated async worker keeps models outside Next.js. Implemented 2026-12-01, deployment pending.
- [x] Retrieve up to six reviews/four document chunks via one shared query embedding, deduplication and bounded context; live assistant quality evaluation pending.
- [x] Generate structured cited claims with authorized inline source excerpts/original identifiers, citation validation and current-source rechecks. Full standalone source-view navigation remains an enhancement.
- [x] Use fixed MongoDB count/rating/category/day aggregations; never infer population counts from vector top-K. Synthetic-app live statistics smoke passed.
- [ ] Persist bounded conversation state and evidence provenance; rehydrate current sources on follow-up.
- [ ] Explain insufficient evidence, incomplete ingestion/indexing, missing app versions, and unavailable release history.
- [x] Answer model has no tools/write privileges, source data is redacted/untrusted, outputs are strictly validated; semantic injection reliability remains an evaluation gate.

**Tests / acceptance:** Twenty grounding cases; 100% citation-reference validity; >=95% human-reviewed claim support; >=90% appropriate abstention on insufficient evidence. Exact counts must state filters/time window/corpus. **Complexity:** Medium/high. **Rollback:** Disable assistant flag; preserve semantic search and canonical data.

## Feature 09 — Secure investigator tools

**Purpose / learning:** Understand tool schemas, deterministic authorization, read/write separation, and domain-service reuse.

**Dependencies:** Feature 08. **Affected areas:** `packages/contracts`, Node-only domain services, API tools, existing quest business logic.

- [x] Implement eight internal LangChain read/draft tools with real invoke tests; connection to an autonomous LangGraph investigator is pending.
- [x] Close over verified actor/application context, validate strict bounded schemas and reauthorize each tool call; metadata-only tool admission audit added.
- [x] Return unavailable from the release-history tool rather than inventing canonical history; document search can retrieve actual release notes.
- [ ] Extract/reuse backend quest logic; migrate authoritative writes into Lambda with regression coverage and lightweight Next.js forwarding where needed.
- [ ] Preserve quest contracts, review links, and XP behavior, with distinct UID/ObjectId types and idempotent side effects.
- [x] Read/draft tool set exposes no raw Mongo, shell, arbitrary HTTP, publishing or task-creation capability. Approved writes are not implemented yet.

**Tests / acceptance:** Correct tool routing/validation; foreign IDs and operators denied; draft tools produce no quests or published responses. **Complexity:** Medium. **Rollback:** Disable tool entrypoints; retain one authoritative service implementation.

## Feature 10 — LangGraph investigation, persistence, and approval

**Purpose / learning:** Understand graph state, conditional edges, checkpoints, replay, human interrupts, and idempotent effects.

**Dependencies:** Feature 09. **Affected areas:** Investigator graph, Mongo checkpoint saver, `ai_actions`, backend approval/quest execution, approval UI.

- [ ] Implement initialization -> authorization/budget -> intent -> read tools -> analysis -> task comparison -> answer/proposal.
- [ ] Compile with MongoDBSaver and server-generated thread IDs mapped to owned runs; no browser access to arbitrary checkpoint IDs.
- [ ] Persist graph/model/prompt versions, evidence references, bounded state, counters, proposal and result references; never persist tokens/credentials or full retrieval payloads.
- [ ] Interrupt on a task proposal; bind approval to exact immutable content/hash/version and expire after seven days.
- [ ] Backend approval verifies a fresh session, current ownership/entitlement, and proposal validity; graph execution rechecks authorization before writing.
- [ ] createApprovedTask is a deterministic backend capability, not an unrestricted model tool; unique aiActionId prevents replay duplicates.
- [ ] Reconcile create-success/resume-failure safely; approval edits require new approval.
- [ ] Default maximums: four model calls, eight tool calls, twelve graph steps, 24,000 aggregate input and 4,000 output tokens, one active tenant run, bounded transport retries included in usage.
- [ ] Use two-minute execution slices, five-minute Lambda timeout, queue visibility at least six times function timeout, and checkpoint/requeue between bounded units. Approval wait consumes no running worker.
- [ ] Retain completed/pending graph content at most seven days and content-free audit records 90 days; purge dependent content on document deletion.

```mermaid
flowchart TD
    Init[Authorized initialization] --> Route[Intent routing]
    Route --> Read[Retrieval / statistics / task tools]
    Read --> Analyze[Analyze cited evidence]
    Analyze --> Enough{Sufficient evidence?}
    Enough -->|No| Limited[Explain limitations]
    Enough -->|Yes| Action{Task warranted?}
    Action -->|No| Answer[Cited answer]
    Action -->|Yes| Draft[Persist proposal]
    Draft --> Pause[Interrupt and checkpoint]
    Pause --> Approval[Fresh owner approval]
    Approval -->|Reject / expire| End[Record and complete]
    Approval -->|Approve| Write[Authorized idempotent backend quest service]
    Write --> Resume[Resume graph and verify result]
    Resume --> End
    Read -->|Transient error| Retry[Bounded retry]
    Retry --> Read
    Retry -->|Exhausted| Fail[Persist failure]
    Answer --> End
    Limited --> End
```

**Tests / acceptance:** Restart across approval; rejection, expiry, changed proposal, concurrent approvals, repeated messages, removed app, foreign run ID, and partial failure. One approved action creates exactly one quest; no unauthorized action succeeds. **Complexity:** High. **Rollback:** Disable new starts/approvals and expire pending work; keep completed quests/audits.

## Feature 11 — Scheduled issue detection

**Purpose / learning:** Understand deterministic scheduling, incremental watermarks, clustering heuristics, and at-least-once delivery.

**Dependencies:** Feature 10. **Affected areas:** Existing AWS scheduler, `ai_automations`, issue records, background queue, notification adapter.

- [ ] Opt-in daily/weekly app investigations; reuse the existing schedule for due-job discovery and add lightweight dispatch reconciliation only as needed.
- [ ] Use ingestion timestamp plus stable ID watermarks, not review date alone; advance after durable results.
- [ ] Skip AI work when no eligible new reviews exist; use deterministic category/count checks first.
- [ ] Start candidate recurring issues at three distinct reviews and compare current/previous seven-day windows. Describe this as a heuristic, not statistical significance.
- [ ] Use the graph to consult known issues/tasks and generate cited summaries/proposals; still require human approval for task creation.
- [ ] Deduplicate jobs, issue/window proposals, and notification intents; use leases, bounded retries, and dead-letter visibility.
- [ ] Reuse email service after validating response handling/idempotency. If an ambiguous timeout cannot be deduplicated by the provider, record uncertain delivery rather than blindly resending.

**Tests / acceptance:** Replayed schedule/window, late reviews, no data, outages, poison jobs, quota exhaustion, existing tasks, and duplicate notification intent. Repeating the same window produces no extra proposal or notification intent. **Complexity:** Medium. **Rollback:** Disable automation separately from collection.

## Feature 12 — Expanded evaluation and operations

**Purpose / learning:** Evaluate the complete system and understand measured reliability/cost limits rather than relying on library installation.

**Dependencies:** Earlier feature tests are already required; this feature broadens them.

- [ ] Add 20 tool/workflow scenarios and 30 adversarial scenarios: prompt injection, cross-tenant leakage, unauthorized writes, malformed arguments, secret canaries, deleted content, and excessive execution.
- [ ] Run the complete regression suite and real Atlas staging integration tests; ordinary MongoDB mocks do not prove Vector Search.
- [ ] Verify extraction isolation, IAM/DB permissions, origin/CSRF protections, safe output rendering, source deletion, and audit persistence.
- [ ] Measure warm retrieval p95 target <2 seconds and investigation p95 <60 seconds excluding queue/approval wait; report actual results.
- [ ] Test model/profile migration, old graph-version resume, lease recovery, dead-letter handling, provider outage, and concurrent spending reservations.
- [ ] Compare retrieval settings, prompts, models, and local embeddings through versioned LangSmith experiments; use deterministic checks and human labels first, sampled LLM judges only when justified.
- [ ] Document dashboards, alarms, feature flags, rollback, retention, capacity, and safe recovery.

**Acceptance:** Zero cross-tenant disclosures/unauthorized writes in adversarial fixtures, no duplicate approved tasks, defined quality gates pass, documented near-free service envelope. **Complexity:** Medium/high. **Rollback:** Switch evaluated configurations/flags without deleting canonical customer data.

## Database and vector reference

Proposed collections: existing users/subscriptions/reviews/quests/audit collection plus `knowledge_documents`, `ai_evidence`, `ai_jobs`, `ai_runs`, `ai_actions`, `ai_usage`, `ai_automations`, `ai_issues`, and checkpoint/pending-write collections. Use shared collections with tenant filters, not one collection/index per tenant.

```ts
type Evidence = {
  tenantId: ObjectId; appId: ObjectId;
  sourceType: 'review' | 'document'; sourceId: ObjectId;
  sourceRevision: string; chunkOrdinal: number;
  locator: { page?: number; heading?: string; startOffset?: number; endOffset?: number };
  text: string; contentHash: string; embeddingProfile: string; embedding: number[];
  rating?: number; category?: string; sourceDate?: Date; appVersion?: string; errorCodes?: string[];
  status: 'ready' | 'superseded' | 'deleted'; createdAt: Date;
};
```

Unique evidence identity: tenant/app/source type/source ID/revision/chunk/profile. Vector profile includes model, dimensions, normalization/redaction, and chunking versions. Metadata-only updates do not re-embed. Add reviewed ordinary indexes for ownership, app/date statistics, due jobs, unique action IDs, and usage buckets. Do not implicitly create production indexes on startup.

```json
{
  "name": "evidence_vector_v1",
  "type": "vectorSearch",
  "definition": {
    "fields": [
      { "type": "vector", "path": "embedding", "numDimensions": 512, "similarity": "cosine" },
      { "type": "filter", "path": "tenantId" },
      { "type": "filter", "path": "appId" },
      { "type": "filter", "path": "sourceType" },
      { "type": "filter", "path": "embeddingProfile" },
      { "type": "filter", "path": "status" },
      { "type": "filter", "path": "rating" },
      { "type": "filter", "path": "category" },
      { "type": "filter", "path": "sourceDate" },
      { "type": "filter", "path": "appVersion" }
    ]
  }
}
```

New APIs are additive: asynchronous AI runs/status, semantic search, document upload/complete/list/delete/reindex, proposal approval/rejection, and automation settings. Retain existing review/quest responses. Backend policies derive tenant from Firebase identity, reject raw DB operators, and enforce current app scope on every operation.

## Verified technology/cost reference — recheck when the feature begins

Read-only metadata on 2026-11-08 returned: langchain 1.6.3, core 1.3.5, OpenAI integration 1.8.2, LangGraph 1.7.2, Mongo checkpoint saver 1.5.1, LangSmith 0.11.8, textsplitters 1.0.2, Zod 4.6.7, pdfjs-dist 6.5.438. Peer ranges were inspected; application compatibility still needs tests. Checkpointer requires MongoDB driver ^6.21.0; OpenAI integration uses a newer SDK than the existing direct integration. Do not install all these packages during monorepo setup.

- Atlas Free: ongoing free tier, approximately 0.5 GB BSON/ordinary-index storage, 100 operations/second, 500 connections, 10 GB in/out per rolling seven days, and three combined Search/Vector indexes. Search performance is not guaranteed by the operations limit. Verify actual deployment/headroom and keep migration overlap capacity.
- LangSmith Developer: one seat, 5,000 base traces/month, 14-day base retention. Set explicit ingestion limits/sampling; avoid automatic extended-retention upgrades. Local audit/usage remains complete even if tracing is sampled/unavailable.
- AWS Lambda: published recurring 1M requests/400,000 GB-seconds monthly allowance; SQS: 1M requests monthly. Both share account usage. Verify remaining allowance.
- Do not assume S3, API Gateway, logs, email, or existing frontend hosting has an applicable ongoing free allowance. Budget actual usage; credits/trials are excluded.
- AI reference rates: GPT-6 Luna $0.10/M input and $0.50/M output tokens; text-embedding-3-small $0.02/M tokens. Owner pays AI separately; these are not assumed free.
- Approximate AI-only monthly demand: development (500 classified reviews, 50 investigations, .25M embedded tokens) ~$0.20; low production (5,000 reviews, 500 investigations, 2M embedded tokens) ~$1.57; moderate (50,000 reviews, 2,000 investigations, 15M embedded tokens) ~$8.20. Assumes 250 input/80 output tokens per classified review, 12k aggregate input/2k aggregate output per investigation, and small evaluation allowances. No caching/batch discount assumed. Actual usage must be measured.
- Additional service estimates before database upgrades: local development $0–.25, low usage $.25–2/month, moderate $1–4/month, conditional on existing free headroom. These are planning estimates, not a guaranteed bill. Atlas Flex adds approximately $8–30/month and is not an automatic choice.
- First likely bottlenecks: Atlas storage/search performance, duplicated ingestion, checkpoint retention, trace volume, document growth, and retries.
- AWS budget alarms are not hard billing caps. Enforce quotas/concurrency/storage limits in code and never claim a strict whole-account spend guarantee.

### Official references

- [npm workspaces](https://docs.npmjs.com/cli/v10/using-npm/workspaces/)
- [Next.js 14 local package transpilation](https://nextjs.org/docs/14/app/api-reference/next-config-js/transpilePackages)
- [LangChain OpenAI integration](https://docs.langchain.com/oss/javascript/integrations/chat/openai)
- [LangGraph MongoDB persistence](https://docs.langchain.com/oss/javascript/langgraph/add-memory)
- [LangGraph interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts)
- [LangSmith evaluation](https://docs.langchain.com/langsmith/evaluate-llm-application)
- [LangSmith trace privacy](https://docs.langchain.com/langsmith/mask-inputs-outputs)
- [LangSmith pricing](https://www.langchain.com/pricing) and [billing/retention](https://docs.langchain.com/langsmith/billing)
- [Atlas Free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)
- [Atlas vector index definitions/limits](https://www.mongodb.com/docs/vector-search/indexes/vector-search-type/)
- [MongoDB pricing](https://www.mongodb.com/pricing)
- [OpenAI model deprecations](https://developers.openai.com/api/docs/deprecations)
- [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)
- [Embeddings guide](https://developers.openai.com/api/docs/guides/embeddings) and [embedding pricing](https://developers.openai.com/api/docs/models/text-embedding-3-small)
- [AWS Lambda runtimes](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html) and [pricing](https://aws.amazon.com/lambda/pricing/)
- [SQS pricing](https://aws.amazon.com/sqs/pricing/), [S3 pricing](https://aws.amazon.com/s3/pricing/), [EventBridge pricing](https://aws.amazon.com/eventbridge/pricing/)
- [OWASP LLM threat model](https://genai.owasp.org/llm-top-10/)
- [Serverless v3 runtime schema](https://raw.githubusercontent.com/serverless/serverless/v3.40.0/lib/plugins/aws/provider.js) and [resource extensions](https://raw.githubusercontent.com/serverless/serverless/v3.40.0/lib/plugins/aws/package/lib/merge-custom-provider-resources.js)

## End-to-end demonstration after Feature 11

Use a synthetic tenant with version 2.4 login complaints and uploaded release notes/troubleshooting documents. Show embeddings and unchanged-content deduplication, real Atlas retrieval, a cited answer, exact-statistics/tool calls, a persisted graph interruption, restart and approval, one created quest despite replay, a repeatable scheduled investigation, and a correlated LangSmith trace/evaluation. Demonstrate foreign-tenant denial, malicious-document rejection of unauthorized instructions, and quota enforcement. Do not claim these capabilities exist before verification.

## Deployment verification gates and open decisions

- Verify live Atlas tier/version, actual indexes/storage, permissions, and network policy.
- Verify Next.js host/build roots, environment variables, and request limits.
- Verify private bucket availability, AWS free allowance consumption, and email delivery/idempotency behavior.
- Verify deployed source revision and model access.
- Choose actual AI dollar/token quotas with the owner when introducing paid model calls; the previous combined cap is superseded.
- Do not enable paid infrastructure if a gate fails. Pause the dependent capability and present the measured free/near-free alternatives.

## Feature completion record

For each implemented feature record: changed behavior/files, explanation of the concept, commands run and actual outcomes, known baseline failures, security/cost effects, rollback, and remaining acceptance items. Stop after the agreed feature so the owner can learn and review before the next one.

**07D12 setup-error correction (2026-11-12):** Owner reported inability to prepare the test app. Local server metadata showed only 401 demo responses, with no successful login POST, so failure occurs before backend/database setup. The UI had hidden authentication failure behind a generic error. Added safe status-specific sign-in feedback and an explicit Finish existing Google sign-in action that waits for Firebase auth initialization, refreshes the persisted user token and uses the same revocation-checked, owner-allowlisted, fresh-login session endpoint. No session forgery, credential extraction or relaxed policy. Expired/revoked demo cookies now return 401. Three new UI regression cases cover missing auth, persisted-login completion without another popup, and absent/stale/foreign identity feedback; 17 focused web tests and production web source TypeScript pass. Requested owner refresh and complete the actual local demo session before retrying setup. No model call, production/fixture write or saved environment change performed by this fix; live end-to-end success is still pending.

**07D12 authenticated setup verified (2026-11-12):** Owner reported Synthetic test app prepared after the session fix. Independent read-only scoped Atlas inspection confirmed the exact marked synthetic identity exists in `appalert_test`, with zero demo documents, vectors and budget runs at inspection time. This verifies real authenticated browser-to-backend setup; upload/extraction remains unverified. AI key remains empty. Asked owner to run the two explicit upload/extraction controls in their signed-in browser; will verify source SHA-256, saved single chunk and heading before claiming live success.

**07D12 live upload/extraction verified (2026-11-12):** Owner completed upload and extraction in their signed-in browser and reported `chunked`. Independent read-only scoped Atlas verification confirmed one document with the expected source SHA-256, one persisted chunk set containing exactly the expected normalized sample text, correct Login issue heading, and no extraction error. Zero document vectors and zero demo budget runs; runtime AI key remains empty. This completes the AI-free authenticated setup/upload/extraction gate, not semantic retrieval or the full RAG demo. User browser actions performed the isolated fixture/storage writes; the verification script itself was read-only. Sample is intentionally retained for the next bounded embedding/retrieval test; do not cancel or delete it before that test. Next: concrete guarded live-run preparation/review, then separately authorized capped AI execution and evidence-grounded retrieval; cancellation and exact-scope cleanup follow after grant-expiry grace.

## Autonomous implementation update — 2026-12-01

The owner authorized continuing normal implementation without stopping for each feature. Implemented the initial Ask Your Reviews backend/UI and asynchronous durable-run layer, plus the secure read/draft LangChain tool foundation. Full explanation, source map, examples, validation and limitations: [AI engineering implementation notes](docs/AI_ENGINEERING_IMPLEMENTATION_NOTES.md). All 610 API tests / 60 suites, 35 focused web tests / 7 suites, API and production-web-source TypeScript, 20 offline contract evaluations and six-Node22-function packaging pass. Read-only live Atlas statistics smoke passed against the existing synthetic app with zero provider calls/writes. No deployment, saved environment change, production mutation or paid inference. Feature 08 is an initial single-question MVP, not completed durable conversation; Feature 09 is read/draft tools, not authoritative quest refactoring. LangGraph/approval/automation remain unimplemented. Do not mark the seven-capability end-to-end demo complete.
