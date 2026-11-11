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
npm run test:web -- --runInBand --watch=false
```

`build:api` packages the existing Serverless configuration; it does **not deploy**. Serverless variable resolution/plugins can still require configured environment values or AWS access. Generated artifacts can contain resolved configuration and are ignored by Git; do not publish them as documentation.

`test:baseline` runs all backend tests and the focused web review/quest/database/authentication contract suites. `test:api` uses Jest with the existing esbuild compiler and mocked network boundaries. Existing wider web test failures are tracked in the feature records; a passing focused baseline is not a full-suite guarantee. Unit tests override service credentials and reject unmocked outgoing network connections.

`eval:classification` defaults to an offline scoring-harness smoke check with no model/database/trace calls. It is not a model-quality benchmark result. See [Feature 04](docs/FEATURE_04_LANGSMITH_EVALUATION.md) for metadata-only LangSmith export, prediction scoring/comparison, seed-label review, and separately enabled live evaluation.

Classification also saves compact tenant-owned summaries in MongoDB's `ai_runs`, with 30-day retention enforced by existing scheduled cleanup. This operational history is separate from the `ai_usage` quota ledger and contains no review text or model summaries.

[Feature 05](docs/FEATURE_05_INGESTION_EMBEDDINGS.md) adds shared review ingestion, stable source identity, owner-scoped background jobs, and versioned review embeddings. Jobs, embeddings, backfills, and the administrative worker remain opt-in. The optional local-model benchmark is a separate dev workspace and requires explicit model download permission in its command. The guide covers scoped deployment installs and the isolated MongoDB integration test.

[Feature 06A](docs/FEATURE_06A_VECTOR_INDEX_SETUP.md) starts semantic search in a small step: `npm run search:setup` prints the proposed index JSON offline. `--check` is an explicitly configured read-only diagnostic. Neither command creates an index or calls OpenAI; retrieval and the search UI are later steps.

[Feature 06B](docs/FEATURE_06B_REVIEW_RETRIEVAL.md) adds backend retrieval for an existing query vector, with tenant/app filtering and live source validation. It is covered by mocked-boundary tests; real Atlas verification, query embeddings, the authenticated API, and the UI are still pending.

[Feature 06C](docs/FEATURE_06C_SEARCH_API.md) connects questions to retrieval through a private authenticated Lambda API. Reuses embedding budgets and metadata-only tracing, with ten searches per tenant per minute and a bounded warm vector cache. Implemented and tested locally; rollout remains disabled and real Atlas verification/UI are pending.

[Feature 06D (UI)](docs/FEATURE_06D_SEARCH_UI.md) adds a pilot-gated Search reviews tab with app/question/rating/version inputs and evidence references. A same-origin, session-authenticated web proxy keeps the backend key on the server; embedding and vector search stay in Lambda. Both web/API flags default off. Live Atlas checks, hybrid retrieval, and quality evaluation remain pending.

[Feature 06E](docs/FEATURE_06E_RETRIEVAL_EVALUATION.md) adds `npm run eval:retrieval`: an offline scoring smoke test, recorded-ranking scoring, and baseline comparison for 30 synthetic cases. It measures Recall@6, Precision@6, rank quality, and evidence-scope violations. No model/Atlas calls occur; seed labels and real retrieval quality remain unverified.

[Feature 06F](docs/FEATURE_06F_LIVE_RETRIEVAL.md) adds `eval:retrieval:live` for the explicitly enabled `appalert_test` database. The first real Atlas run exposed weak nearest matches for an unrelated query. The [score-filter refinement](docs/FEATURE_06F_SCORE_FILTER.md) adds a configurable pilot floor and a cached-only rerun that now passes the synthetic fixture checks without more AI calls. Independent quality validation and rollout approval remain pending. This CLI never falls back to the application's DB_URI.

## Independent deployments

Moving to one Git repository does not combine the runtimes:

- **Web:** the frontend provider must use the monorepo, install dependencies from the root lockfile, and build `@appreviewquest/web`. If a provider exposes a project root setting, select `apps/web` and enable access to the workspace root/shared packages. Exact provider configuration must be verified before deployment.
- **API:** run the existing Serverless v3 CLI in `apps/api`, with the intended stage and credentials, as a separate deployment. The service name, API routes, deployment-bucket naming, region, and schedule are unchanged by this migration.
- Serverless v3 retains a Node 20 schema placeholder, with CloudFormation overrides generating **Node 22 for both Lambdas**. Packaging rejects artifacts containing another Lambda runtime. The manual function has a 28-second timeout; the scheduled function retains 900 seconds.
- Changes to shared packages must trigger checks for both consuming apps.

No provider settings, production environment variables, infrastructure, or data are changed automatically by local setup. See [Feature 01 notes](docs/FEATURE_01_MONOREPO.md) before a future deployment.

## Working through the roadmap

See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). Work proceeds **one feature at a time**, with an explanation, implementation, verification, and owner review before the next feature. Hosting/services should remain free or near-free; model and embedding calls have a separately planned budget.
