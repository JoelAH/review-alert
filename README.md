# AppReviewQuest

AppReviewQuest collects app-store feedback and helps developers organize reviews into development quests. This repository contains the existing Next.js application and AWS Lambda backend as independently deployable npm workspaces.

## Features

- Collect reviews from Google Play, the Apple App Store and the Chrome Web Store.
- Track product tasks and [audit collection and notifications](docs/REVIEW_AUDIT_LOG.md).
- Enable [semantic search](docs/FEATURE_06A_VECTOR_INDEX_SETUP.md), document retrieval and the [AI assistant](docs/AI_ENGINEERING_IMPLEMENTATION_NOTES.md) with your own credentials and budgets.
- Give registered MCP clients read-only access to selected apps through [agent connections](docs/MCP_ROLLOUT.md).

## Open source

Released under the [MIT license](LICENSE). Third-party dependencies retain their own licenses. Use your own service accounts and development credentials. Hosted services and AI calls can incur charges.

See [Contributing](CONTRIBUTING.md) for the test workflow and [Security](SECURITY.md) for private reports.

## Layout

```text
apps/web/             Next.js dashboard, session handling, existing application APIs
apps/api/             AWS Lambda collection, classification, scheduled jobs, Serverless v3
packages/             Shared contracts/domain packages when extracted feature by feature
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

[Agent connections](docs/MCP_ROLLOUT.md) covers the opt-in MCP Lambda, OAuth, app selection, read tools and remaining pilot checks.

`eval:classification` defaults to an offline scoring-harness smoke check with no model/database/trace calls. It is not a model-quality benchmark result. See [Feature 04](docs/FEATURE_04_LANGSMITH_EVALUATION.md) for metadata-only LangSmith export, prediction scoring/comparison, seed-label review, and separately enabled live evaluation.

Classification also saves compact tenant-owned summaries in MongoDB's `ai_runs`, with 30-day retention enforced by existing scheduled cleanup. This operational history is separate from the `ai_usage` quota ledger and contains no review text or model summaries.
