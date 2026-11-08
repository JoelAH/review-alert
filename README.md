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

The emulator runs the existing handlers, which may call MongoDB, app stores, OpenAI, or email depending on the request. Only start/invoke it with deliberately configured development credentials. Serverless v3's emulator does not establish compatibility with a future Lambda runtime upgrade.

### Environment configuration

Keep web environment variables in `apps/web/.env.local` (the migrated local `.env` also works). Keep backend variables in `apps/api/.env`. Never put secrets in root shared packages or commit environment files.

The monorepo migration preserves local environment files without printing or changing their values. The existing frontend/backend READMEs are retained in their app directories for historical context; their template/deployment guidance may be outdated. Follow this root README for workspace commands.

## Verification commands

```sh
npm run build:web
npm run build:api
npm run lint
npm run test:baseline
npm run test:web -- --runInBand --watch=false
```

`build:api` packages the existing Serverless configuration; it does **not deploy**. Serverless variable resolution/plugins can still require configured environment values or AWS access. Generated artifacts can contain resolved configuration and are ignored by Git; do not publish them as documentation.

`test:baseline` runs the backend characterization tests and the focused review/quest/database contract suites introduced in Feature 02. `test:api` uses Jest with the existing esbuild compiler and mocked network boundaries. Existing wider web test failures are tracked in the feature record; a passing focused baseline is not a full-suite guarantee. Unit tests override service credentials and reject unmocked outgoing network connections.

## Independent deployments

Moving to one Git repository does not combine the runtimes:

- **Web:** the frontend provider must use the monorepo, install dependencies from the root lockfile, and build `@appreviewquest/web`. If a provider exposes a project root setting, select `apps/web` and enable access to the workspace root/shared packages. Exact provider configuration must be verified before deployment.
- **API:** run the existing Serverless v3 CLI in `apps/api`, with the intended stage and credentials, as a separate deployment. The service name, API routes, deployment-bucket naming, region, and schedule are unchanged by this migration.
- The legacy Lambda configuration still targets Node 20. Node 22 overrides and package assertions are explicitly scheduled in Feature 03; do not redeploy the legacy runtime as part of Feature 01.
- Changes to shared packages must trigger checks for both consuming apps.

No provider settings, production environment variables, infrastructure, or data are changed automatically by local setup. See [Feature 01 notes](docs/FEATURE_01_MONOREPO.md) before a future deployment.

## Working through the roadmap

See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). Work proceeds **one feature at a time**, with an explanation, implementation, verification, and owner review before the next feature. Hosting/services should remain free or near-free; model and embedding calls have a separately planned budget.
