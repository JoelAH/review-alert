# Feature 02 — Existing classifier and regression baseline

Completed locally: 2026-11-08. Feature 03 (LangChain/model migration) has not started.

## Start here: follow one review

Use the synthetic fixture at [`test/fixtures/review-lifecycle.json`](../test/fixtures/review-lifecycle.json). It contains no customer data.

The customer says: **“The app freezes after login.”** The supplied test classification is NEGATIVE / BUG / HIGH with a short summary. These are mocked outputs for checking application behavior, not measurements of a live model's accuracy.

```mermaid
sequenceDiagram
    participant Timer as AWS scheduled event
    participant Handler as schedule/handler.ts
    participant Process as schedule/process.ts
    participant Store as Store scraper (mocked)
    participant DB as MongoDB models (mocked)
    participant AI as classify.ts / OpenAI (mocked)
    participant Mail as Email (mocked)
    Timer->>Handler: event, context
    Handler->>DB: await shared connection
    Handler->>Process: processApps()
    Process->>DB: load users, subscriptions, apps
    Process->>Store: fetch recent reviews
    Process->>Process: normalize name/text/rating/date; apply cutoff
    Process->>DB: find duplicate; save canonical review
    Process->>AI: [{ id: saved MongoDB review ID, text }]
    AI-->>Process: { results: [{ id, sentiment, category, priority, summary }] }
    Process->>DB: update classification; record audit events
    Process->>Mail: notify owner
```

Read the implementation in this order:

1. [`schedule/index.ts`](../apps/api/src/functions/schedule/index.ts): the existing two-hour AWS schedule.
2. [`schedule/handler.ts`](../apps/api/src/functions/schedule/handler.ts): Lambda receives **event first, context second**, waits for a DB connection, then processes reviews.
3. [`schedule/process.ts`](../apps/api/src/functions/schedule/process.ts): finds users and eligible apps, calls the store scraper, normalizes each result, checks for an existing review, and saves new records.
4. [`classify.ts`](../apps/api/src/libs/services/classify.ts): sends the saved review ID and text to the provider, parses JSON, and returns classification results.
5. Back in `process.ts`: category is stored as `review.quest`, alongside sentiment, priority, and summary. The scheduler also writes audit records and calls the email service.
6. [`web review route`](../apps/web/src/app/api/reviews/route.ts): verifies the Firebase session, loads its MongoDB owner, queries owned reviews, and formats the feed/overview response.
7. [`CreateQuestButton`](../apps/web/src/components/dashboard/CreateQuestButton.tsx) and [`quest route`](../apps/web/src/app/api/quests/route.ts): the owner creates a quest from a review. The current classifier does **not** create tasks or write replies automatically.

App-save ingestion is a second entry point: `onSaveApp.ts` calls the API's `update-reviews` handler and `update.ts`. It has different deduplication/notification behavior; Feature 05 will unify those collectors. This feature does not replace them.

## The three identities to distinguish

| Identity | Example fixture | Used for |
| --- | --- | --- |
| Firebase UID | `firebase-synthetic-owner` | Authentication and the existing XP service |
| MongoDB user ObjectId | owner `_id` | Review/quest ownership queries |
| Internal app ObjectId | app `_id` | Review ownership/application relationship |

The external store app identifier (`example.synthetic.app`) is different from the internal app ObjectId. Model-returned review IDs are correlation data, not authorization.

## What a characterization test proves

A characterization test describes observable behavior before changing an implementation. It lets us replace the direct OpenAI integration with LangChain later while preserving expected caller behavior.

The classifier tests cover empty input, JSON parsing, result extraction, categories/sentiments, empty content, missing arrays, and provider errors. The scheduled lifecycle test keeps the real normalization/classification/orchestration code and substitutes only external boundaries: stores, model HTTP calls, database methods, and email.

This is different from asking a real model whether login failures are a bug. That is an evaluation problem, scheduled for Feature 04. No paid inference or live database is needed for these tests.

## Changes in this feature

- Added a Node/Jest backend test setup using the API's existing esbuild compiler. Jest dependencies match versions already used by the web workspace; no AI libraries were added.
- Added synthetic service environment values and outgoing-network guards. The API test setup never loads `.env`; the web setup overrides live values that next/jest may load.
- Repaired review/quest tests to use actual exported routes, ObjectIds, Mongoose query chains, aggregation results, and wrapped quest responses.
- Replaced stale detail-review PUT tests with GET/DELETE authorization/error tests. Review linking is tested through the actual collection-level PUT endpoint.
- Removed stale collection-level quest PUT cases; updates are covered through `/quests/[questId]`.
- Replaced tests that only called an XP mock with route-level tests exercising actual quest creation/update and review linking. Missing/foreign records, spoofed user fields, revoked sessions, and invalid IDs are covered where applicable.
- Fixed quest creation/state-change XP calls to pass the authenticated Firebase UID. Persisted quest ownership still uses the MongoDB ID.
- Fixed DB connection caching in both applications: concurrent callers await the pending connection, a failed connection can be retried, and a disconnected established connection can reconnect. Web callers retain the existing return shape.
- Fixed the scheduled handler's argument order and propagate operational failures so AWS can report/retry them. The handler logs a safe failure label rather than raw connection errors.
- Added a shared classified-review fixture validated against both applications' existing review schemas, without connecting to MongoDB.

No model, system prompt, taxonomy, API response shape, infrastructure, schedule rate, or customer data was changed.

## Run the learning baseline

From the repository root:

```sh
npm run test:baseline
```

This runs all backend characterization tests and focused web review/quest/database/schema contract tests. The normal `npm test` command still runs the full web suite; unrelated failures are not excluded from that command.

To inspect a smaller piece:

```sh
npm run test:api -- --runTestsByPath src/libs/services/__tests__/classify.test.ts
npm run test:api -- --runTestsByPath src/functions/schedule/__tests__/process.test.ts
```

The backend transformer does not hoist `jest.mock`; backend tests declare mocks before requiring subjects. The tests do not need actual OpenAI keys, store credentials, email credentials, or a reachable MongoDB.

## Verification results

- `npm run test:baseline`: **13 suites passed, 136 tests passed** (31 backend + 105 web); three explicitly pending assertions belong to later work.
- `npm exec --workspace @appreviewquest/api -- tsc --noEmit`: passed, including the new backend tests.
- `npm run build:api`: passed using build-only placeholder environment values; no deployment or handler invocation.
- `npm run build:web`: passed production compilation, lint/type checking, static generation, and trace collection. Existing warnings remain.
- A separate whole-web `tsc --noEmit --incremental false` run remains red with 170 diagnostics in the wider existing test/application tree (for example missing `mongodb-memory-server` and stale gamification test APIs). The final focused review/quest/DB/contract/setup files have no diagnostics in that run. A successful Next.js production build is not a claim that every test file type-checks.
- Wider web suite exploratory run: **38 suites passed / 52 failed; 1,042 tests passed / 223 failed / 1 todo** in approximately 108 seconds. It includes failures in UI expectations, accessibility, gamification, retries, password-strength expectations, and older jsdom/server-model mocks. This run occurred before the last two focused ownership assertions and minor network-spy cleanup. It is not a full-suite green baseline or proof that all wider failures predate this feature.
- The focused pre-change review/quest run failed all six suites (47 failed / 44 passed tests plus startup failures); the corresponding focused routes now pass without pending retry timers.

## Known limits, explicitly left for subsequent features

Three TODO assertions record unfinished work rather than claiming it passes:

1. Full classifier result-field/enum validation.
2. Foreign/repeated/missing model-result ID rejection before persistence.
3. Frontend schema/client-type support for backend-generated summaries.

The current classifier still uses its old pinned model configuration. Unit tests characterize that source string; they do not prove live availability. The documented model migration, validation, scoped writes, token/cost limits, and safe provider handling belong to Feature 03 and must precede enabling new AI workloads.

Other observed limits remain: ingestion is not atomically idempotent; manual/scheduled collection differs; schemas still differ beyond the common fixture; some existing linked-task ownership checks require strengthening; the Lambda deployment configuration still targets Node 20. Those are tracked in the main plan. Network-free mocked tests do not establish live MongoDB or provider behavior.

## Rollback and next learning checkpoint

This feature is local and uncommitted. Revert its isolated application fixes/test tooling without reverting the completed monorepo migration. No production data or infrastructure rollback is needed.

Before Feature 03, review the lifecycle test and explain: why we save before classification, why IDs correlate results but do not authorize writes, what happens when the provider fails, and why unit tests differ from model-quality evaluations. Stop for owner review before adding LangChain.
