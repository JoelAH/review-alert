# AppReviewQuest

AppReviewQuest collects app-store feedback and helps developers organize reviews into development quests. This repository contains the existing Next.js application and AWS Lambda backend as independently deployable npm workspaces.

## Layout

```text
apps/web/             Next.js dashboard, session handling, existing application APIs
apps/api/             AWS Lambda collection, classification, scheduled jobs, Serverless v3
packages/             Shared contracts/domain packages when extracted feature by feature
IMPLEMENTATION_PLAN.md Feature roadmap, learning goals, acceptance criteria, and status
docs/                 Migration notes and feature verification records
```

New AI analysis, extraction, embeddings, retrieval, and agent workflows belong in the Lambda backend. Next.js handles presentation and lightweight authenticated forwarding. Existing Next.js business routes migrate gradually with regression coverage.

## Local development

Use Node.js 22 (`nvm use`) and npm 10. Install from the repository root:

```sh
npm ci
npm run dev:web
```

The web application keeps its existing development port, **8000**. To run the existing Lambda API emulator in a separate terminal:

```sh
npm run dev:api
```

The emulator runs the existing handlers, which may call MongoDB, app stores, OpenAI, or email depending on the request. Only start/invoke it with deliberately configured development credentials. Packaging checks and handler smoke tests cover the Node.js 22 artifacts; the emulator alone does not establish deployment compatibility.

### Environment configuration

Keep web environment variables in `apps/web/.env.local` (the migrated local `.env` also works). Keep backend variables in `apps/api/.env`. Never put secrets in root shared packages or commit environment files.

The backend example is [apps/api/.env.example](apps/api/.env.example). Classification is disabled by default and requires an owner UID allowlist plus explicit monthly token limits. Manual ingestion now verifies the web Firebase session and app ownership in Lambda. Before enabling or deploying, follow the configuration and rollout checks in [Feature 03](docs/FEATURE_03_LANGCHAIN_CLASSIFICATION.md).

The monorepo migration preserves local environment files without printing or changing their values. The existing frontend/backend READMEs are retained in their app directories for historical context; their template/deployment guidance may be outdated. Follow this root README for workspace commands.

## Verification commands

```sh
npm run build:web
npm run build:api
npm run lint
npm run test:baseline
npm run eval:classification
npm run check:mcp
npm run test:web -- --runInBand --watch=false
```

`build:api` packages the existing Serverless configuration; it does **not deploy**. Serverless variable resolution/plugins can still require configured environment values or AWS access. Generated artifacts can contain resolved configuration and are ignored by Git; do not publish them as documentation.

`test:baseline` runs all backend tests and the focused web review/quest/database/authentication contract suites. `test:api` uses Jest with the existing esbuild compiler and mocked network boundaries. Existing wider web test failures are tracked in the feature records; a passing focused baseline is not a full-suite guarantee. Unit tests override service credentials and reject unmocked outgoing network connections.

[Agent connections](docs/MCP_ROLLOUT.md) covers the opt-in MCP Lambda, OAuth, app selection, read tools and remaining pilot checks. The [feature plan](docs/MCP_ACCOUNT_ACCESS_PLAN.md) and [original compatibility investigation](docs/MCP_FEATURE_01_FOUNDATION.md) record the design history.

`eval:classification` defaults to an offline scoring-harness smoke check with no model/database/trace calls. It is not a model-quality benchmark result. See [Feature 04](docs/FEATURE_04_LANGSMITH_EVALUATION.md) for metadata-only LangSmith export, prediction scoring/comparison, seed-label review, and separately enabled live evaluation.

Classification also saves compact tenant-owned summaries in MongoDB's `ai_runs`, with 30-day retention enforced by existing scheduled cleanup. This operational history is separate from the `ai_usage` quota ledger and contains no review text or model summaries.

[Feature 05](docs/FEATURE_05_INGESTION_EMBEDDINGS.md) adds shared review ingestion, stable source identity, owner-scoped background jobs, and versioned review embeddings. Jobs, embeddings, backfills, and the administrative worker remain opt-in. The optional local-model benchmark is a separate dev workspace and requires explicit model download permission in its command. The guide covers scoped deployment installs and the isolated MongoDB integration test.

[Feature 06A](docs/FEATURE_06A_VECTOR_INDEX_SETUP.md) starts semantic search in a small step: `npm run search:setup` prints the proposed index JSON offline. `--check` is an explicitly configured read-only diagnostic. Neither command creates an index or calls OpenAI; retrieval and the search UI are later steps.

[Feature 06B](docs/FEATURE_06B_REVIEW_RETRIEVAL.md) adds backend retrieval for an existing query vector, with tenant/app filtering and live source validation. It is covered by mocked-boundary tests; real Atlas verification, query embeddings, the authenticated API, and the UI are still pending.

[Feature 06C](docs/FEATURE_06C_SEARCH_API.md) connects questions to retrieval through a private authenticated Lambda API. Reuses embedding budgets and metadata-only tracing, with ten searches per tenant per minute and a bounded warm vector cache. Implemented and tested locally; rollout remains disabled and real Atlas verification/UI are pending.

[Feature 06D (UI)](docs/FEATURE_06D_SEARCH_UI.md) adds a pilot-gated Search reviews tab with app/question/rating/version inputs and evidence references. A same-origin, session-authenticated web proxy keeps the backend key on the server; embedding and vector search stay in Lambda. Both web/API flags default off. Live Atlas checks, hybrid retrieval, and quality evaluation remain pending.

[Feature 06E](docs/FEATURE_06E_RETRIEVAL_EVALUATION.md) adds `npm run eval:retrieval`: an offline scoring smoke test, recorded-ranking scoring, and baseline comparison for 30 synthetic cases. It measures Recall@6, Precision@6, rank quality, and evidence-scope violations. No model/Atlas calls occur; seed labels and real retrieval quality remain unverified.

[Feature 06F](docs/FEATURE_06F_LIVE_RETRIEVAL.md) adds `eval:retrieval:live` for the explicitly enabled `appalert_test` database. The first real Atlas run exposed weak nearest matches for an unrelated query. The [score-filter refinement](docs/FEATURE_06F_SCORE_FILTER.md) adds a configurable pilot floor and a cached-only rerun that now passes the synthetic fixture checks without more AI calls. Independent quality validation and rollout approval remain pending. This CLI never falls back to the application's DB_URI.

[Feature 07A](docs/FEATURE_07A_DOCUMENT_FOUNDATION.md) starts documents with file policy, preliminary byte checks, app-owned metadata drafts, and bounded tenant quota reservations/cancellation. It is an internal foundation, not a working upload endpoint. Actual private storage, completion/cleanup, extraction, and document embeddings are later slices. No provider calls or cloud changes were made.

[Feature 07B](docs/FEATURE_07B_PRIVATE_S3_UPLOADS.md) adds private S3 upload/completion/cancellation API code, integrity checks, protected copies, and cleanup. The approved dev bucket/policy are now created; 13 live S3 smoke checks passed with all synthetic test objects removed. The app API is not deployed and upload/cleanup flags remain off. No AI calls were made. `npm run documents:storage-smoke` is an explicitly enabled dev-only protocol check, not a production test.

[Feature 07C](docs/FEATURE_07C_DOCUMENT_EXTRACTION.md) adds bounded PDF/text/Markdown extraction and LangChain text splitting in a separate backend worker, preserving page/heading references. The existing scheduler can process two files per run behind a default-off flag. Chunk storage, retry/cancellation fences and derived-text cleanup are implemented locally; document embeddings and RAG come next. No AI calls or application deployment.

[Feature 07D1](docs/FEATURE_07D1_DOCUMENT_EMBEDDINGS.md) prepares document vectors using the existing embedding adapter, scoped caching, shared token/storage budgets and safe tracing. A separate default-off switch limits scheduled work to one small batch per invocation. Tests use mocked AI calls; document vector search and explicit recovery/reindex controls come next.

[Feature 07D2](docs/FEATURE_07D2_DOCUMENT_SEARCH.md) adds document vector retrieval with live ownership/revision/hash checks, citations and a separate default-off search route in the existing Lambda. Review/document questions share query cost controls. The index definition and read-only setup check are prepared; no live index creation, AI call or deployment was performed.

[Feature 07D3](docs/FEATURE_07D3_DOCUMENT_RECOVERY.md) adds owner-requested retry/reindex controls, cache-only recovery by default, explicit paid-call permission, atomic audit history and processing-generation checks. Same-source published evidence remains readable during reindexing. Recovery stays disabled; no AI calls or deployment were made.

[Feature 07D4](docs/FEATURE_07D4_DOCUMENT_UI.md) adds the owner-gated Documents tab for direct private S3 upload, status/refresh, safe recovery/removal and cited document search. Next.js forwards metadata through a validated authenticated proxy; heavy work remains in Lambda. The UI flag defaults off; staging deployment/index/CORS and a tiny budgeted live demo remain pending.

[Feature 07D5 preparation](docs/FEATURE_07D5_STAGING_PREPARATION.md) adds an offline 102-byte demo plan and a read-only staging checker (`npm run documents:staging -- --plan`). The test database connects and private bucket safeguards pass; the document index and localhost CORS allowance are missing, and storage allocation remains unconfirmed. No live demo, AI call or external write was performed.

[Feature 07D6 setup](docs/FEATURE_07D6_STAGING_SETUP.md) adds an optional default-off dev-only localhost CORS setting and guarded fixed-namespace index setup command. Template validation and tests passed before external-change approval; the approved follow-up is recorded below.

07D6 approved follow-up: the owner confirmed M0 and approved proceeding. After capacity inspection, the test document index is READY and the existing private dev bucket allows localhost uploads. All five metadata readiness checks pass; [applied-state evidence](docs/benchmarks/FEATURE_07D6_APPLIED.json). No AI calls, app deployment or tier upgrade; isolated runtime/session setup and durable demo budgeting still precede the live demo.

## Independent deployments

Moving to one Git repository does not combine the runtimes:

- **Web:** the frontend provider must use the monorepo, install dependencies from the root lockfile, and build `@appreviewquest/web`. If a provider exposes a project root setting, select `apps/web` and enable access to the workspace root/shared packages. Exact provider configuration must be verified before deployment.
- **API:** run the existing Serverless v3 CLI in `apps/api`, with the intended stage and credentials, as a separate deployment. The service name, API routes, deployment-bucket naming, region, and schedule are unchanged by this migration.
- Serverless v3 retains a Node 20 schema placeholder, with CloudFormation overrides generating **Node 22 for both Lambdas**. Packaging rejects artifacts containing another Lambda runtime. The manual function has a 28-second timeout; the scheduled function retains 900 seconds.
- Changes to shared packages must trigger checks for both consuming apps.

No provider settings, production environment variables, infrastructure, or data are changed automatically by local setup. See [Feature 01 notes](docs/FEATURE_01_MONOREPO.md) before a future deployment.

## Working through the roadmap

See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). Work proceeds **one feature at a time**, with an explanation, implementation, verification, and owner review before the next feature. Hosting/services should remain free or near-free; model and embedding calls have a separately planned budget.

[Feature 07D7 demo budget](docs/FEATURE_07D7_DEMO_BUDGET.md) adds a tested, restart-safe MongoDB admission guard for the future two-attempt / 256-token staging demo. It is not yet wired to live document processing. No paid calls or live database writes were made.

[Feature 07D8 local service wiring](docs/FEATURE_07D8_DEMO_RUNTIME.md) connects the demo guard to the real embedding/search services through an internal adapter restricted to the approved test scope. Existing monthly quotas and default API behavior remain in place. The authenticated launcher/browser demo is still pending; no live AI calls were made.

[Feature 07D9 authenticated setup](docs/FEATURE_07D9_AUTHENTICATED_SETUP.md) adds `npm run documents:demo-setup -- --plan` and guarded, insert-only synthetic user/app preparation using a privately supplied verified session. No live fixture was created; the command has no paid AI execution mode.

[Feature 07D10 browser upload demo](docs/FEATURE_07D10_BROWSER_UPLOAD_DEMO.md) adds a default-off local page, dedicated Firebase session bridge and AI-free loopback backend for one fixed S3 upload and explicitly scoped extraction. It was tested with mocks; no servers, uploads or paid calls were run.

[Feature 07D11 scoped cleanup](docs/FEATURE_07D11_SCOPED_DEMO_CLEANUP.md) adds confirmed exact-scope removal for the local sample and synthetic identity, with upload-expiry grace and retained spending records. No live deletion occurred. Local demo launch awaits selection of the authorized login account.

07D12 live follow-up: authenticated synthetic setup, real sample upload and extraction are now verified by the owner’s browser flow plus independent Atlas checksum/chunk/heading checks. No AI calls were used; the sample is retained for the capped embedding/search demo. [Evidence](docs/benchmarks/FEATURE_07D12_LOCAL_LAUNCH.json).

## AI assistant implementation update

The initial Ask Your Reviews assistant and eight secure read/draft LangChain tools are implemented behind default-off `AI_ASSISTANT_ENABLED`. Heavy work runs in a dedicated async Lambda; Next.js submits/polls and renders cited evidence and exact database statistics. No deployment or paid inference was performed. See [implementation notes, learning examples and remaining work](docs/AI_ENGINEERING_IMPLEMENTATION_NOTES.md). Offline checks: `npm run eval:assistant`.
