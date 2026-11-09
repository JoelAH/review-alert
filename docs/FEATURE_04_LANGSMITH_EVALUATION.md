# Feature 04 — LangSmith tracing and initial evaluation

Implemented locally on 2026-11-09. No deployment, paid model call, or trace upload to a real LangSmith account was performed. Live verification and human label review remain pending. Feature 05 has not started.

## What this adds

LangChain runs the model operation. **LangSmith observes it.** A trace records an execution and the operations inside it, with timing and safe diagnostic information.

Evaluation answers a different question: **did the model make the correct classification?** A fast, error-free request can still return the wrong category. We need both tracing and evaluation.

This feature introduces:

- Explicit metadata-only LangSmith instrumentation around the existing classifier and its model attempts.
- Safe operational logs independent of LangSmith availability.
- A small MongoDB `ai_runs` history independent of trace export/sampling, added at the owner's request.
- A versioned dataset of 70 synthetic reviews with proposed labels, awaiting independent human review.
- Offline deterministic scoring, saved reports, comparison against earlier reports, and a separately enabled live evaluation command.

## Follow the code

| File, relative to the monorepo | Learning purpose |
| --- | --- |
| `apps/api/src/libs/ai/observability.ts` | Creates one classification trace with child model attempts; exports only allowlisted fields |
| `apps/api/src/libs/services/classify.ts` | Wraps the existing operation and each provider attempt without changing its result contract |
| `apps/api/src/libs/ai/versions.ts` | Identifies the prompt and response schema used in a run |
| `apps/api/src/libs/ai/run-history.ts` | Saves allowlisted terminal run summaries and prunes expired history |
| `apps/api/src/libs/models/ai-run.ts` | Strict schema for the additive `ai_runs` collection |
| `apps/api/src/evaluation/dataset.ts` | Synthetic examples, expected labels, stable IDs, dataset version, and explicit review status |
| `apps/api/src/evaluation/score.ts` | Computes accuracy, precision, recall, macro-F1, schema/ID validity, and failed case IDs |
| `apps/api/src/evaluation/cli.ts` | Separates offline smoke/scoring commands from explicitly enabled live calls |
| `apps/api/src/libs/ai/__tests__/observability.test.ts` | Exercises actual LangSmith SDK serialization against fake HTTP and checks privacy/failure behavior |
| `apps/api/src/evaluation/__tests__/score.test.ts` | Checks scoring mathematics, missing/invalid predictions, offline comparisons, and live-mode guards |

Backend TypeScript now explicitly uses CommonJS, matching the existing packaged Lambda format and allowing the evaluation CLI's deferred imports. The CLI reuses existing `ts-node` and `tsconfig-paths`; it imports database/model-call code only in live mode.

## What a trace contains

```text
review.classification
├── classification.model_attempt   batch 1, initial attempt
├── classification.model_attempt   batch 1, retry, if permitted
└── classification.model_attempt   batch 2, if needed
```

The root includes a random execution ID, model/prompt/schema versions, review count, attempt count, latency, known token totals, estimated known cost, and a safe error code if needed. Remote metadata includes an HMAC-derived tenant reference rather than the Mongo user ID. Each child records start/end times, batch count, retry number, known usage, and safe error status. `ls_provider`, `ls_model_name`, and usage metadata identify the model and reported token/cost estimates.

**No review text, review IDs, application IDs, Firebase UIDs, model summaries, credentials, or raw exception messages enter trace payloads.** Inputs and outputs are empty objects, and the SDK additionally hides them and omits automatic runtime metadata. Production and development use the same privacy policy. Consequently the LangSmith prompt playground and content inspection are unavailable for these traces; synthetic evaluation files are the place to inspect example classifications.

Usage without a trustworthy provider report is marked unknown. Known cost is not total billed cost when an attempt's usage is unknown. MongoDB accounting still conservatively retains the full reservation for those attempts. Cost fields use the existing candidate's standard price estimate, not an authoritative invoice; update estimates when the model or pricing changes.

## How export works safely in Lambda

The adapter collects completed spans in memory, then awaits one `Client.batchIngestRuns()` request before the classifier returns. This explicit API call does not leave a background tracing queue to flush later. It uses a one-second network timeout and zero retries. If less than two seconds remain before the supplied deadline, export is skipped. Transport/scheduling overhead is not an exact wall-clock guarantee.

An export failure produces a safe warning and preserves the classifier's original result or error. Local `ai_classification` logs are emitted regardless of export being disabled, sampled out, unavailable, or skipped. They contain no tenant identity or content. These logs use the existing Lambda/CloudWatch path, not a new logging service. Apply existing log access controls and set appropriate retention before deployment; no retention policy was changed here.

The SDK is pinned at **langsmith 0.11.8**, verified against npm and its installed TypeScript API. This was already the transitive SDK version; it is now a direct API dependency. See the official guidance for [manual instrumentation](https://docs.langchain.com/langsmith/trace-with-api), [hiding inputs/outputs](https://docs.langchain.com/langsmith/mask-inputs-outputs), [LLM token and cost metadata](https://docs.langchain.com/langsmith/log-llm-trace), and [serverless export completion](https://docs.langchain.com/langsmith/serverless-environments).

## MongoDB run history — owner-requested addition

Three records serve different purposes:

| Record | Purpose |
| --- | --- |
| `ai_usage` in MongoDB | Authoritative quota reservations and accounting |
| `ai_runs` in MongoDB | Compact operational classification history |
| Logs / optional LangSmith traces | Detailed diagnosis and execution inspection |

One terminal summary is saved per observed classification invocation, even when LangSmith export is disabled or sampled out. Valid requests rejected because classification is disabled or configuration is invalid also get zero-attempt summaries. Empty batches and rejected identity/input validation are not recorded. Example shape:

```ts
{
  _id: 'random-execution-uuid', // Same ID as the trace/log record, when traced.
  tenantId: ObjectId('...'),   // Server-derived Mongo user ID, not Firebase UID.
  operation: 'review.classification',
  status: 'completed',        // Or failed / deferred.
  model: 'gpt-6-luna',        // Absent when configuration was rejected.
  promptVersion: 'classification-v1',
  schemaVersion: 'classification-schema-v1',
  reviewCount: 10,
  attempts: 1,
  retries: 0,
  inputTokens: 100,
  outputTokens: 20,
  unknownUsageAttempts: 0,
  estimatedKnownCostUsd: 0.00002,
  // errorCode on failure/defer; startedAt, completedAt, latencyMs, expiresAt.
}
```

The helper explicitly selects fields rather than saving arbitrary trace metadata. No review bodies, summaries, review IDs, credentials, Firebase UIDs, or provider error text are stored. MongoDB keeps the internal tenant reference for ownership; future history endpoints must derive that tenant from authentication and filter every read accordingly. No public endpoint or dashboard has been added in this change.

Disabled policy, quota denial, unavailable usage accounting, and insufficient execution time produce `deferred`; other analysis failures produce `failed`. `completed` means the classifier produced validated results. It does **not** confirm subsequent review persistence, notifications, or an entire workflow completed. Known token/cost totals exclude unreported usage; `unknownUsageAttempts` prevents treating those figures as the full bill.

Insert-only upserts match both execution ID and tenant. The native unique `_id` index prevents duplicate IDs and a colliding ID cannot overwrite another tenant's record. This behavior is unit-tested with mocked writes, not verified against live Atlas.

Retention is **30 days**, using the existing two-hour scheduler to delete records whose `expiresAt` has passed. Actual deletion is eventual and is delayed if scheduling or cleanup fails. No TTL index, collection migration, paid service, or production write was performed. At small volumes this avoids an additional index; a future growing-history query UI should add tenant/date and expiry indexes through an explicit migration.

History writes are awaited and best effort. They use a 500 ms server execution limit, disable disconnected Mongoose buffering, and are skipped if less than 1.5 seconds remain before the supplied deadline. Server execution limits are not a hard network timeout. Storage failures log only the execution ID and preserve the original classification result/error. Consequently a timed-out Lambda or unavailable database can leave a missing summary. This is operational history, not a durable approval/action audit or LangGraph checkpoint; future write-capable workflows need stronger guarantees.

The live evaluation command writes its summaries only to the explicitly selected `appreviewquest_evaluation` database. Existing scheduled cleanup runs against the configured application database; evaluation history in a separate database requires its own deliberate cleanup after experiments. A normal application database run creates no synthetic review records.

## Configuration

Automatic tracing remains disabled:

```env
LANGSMITH_TRACING=false
LANGCHAIN_TRACING_V2=false
```

Enabling those flags rejects classifier configuration, because automatic tracing could capture content outside our allowlist. Use our explicit exporter instead:

| Variable | Default / requirement |
| --- | --- |
| `AI_TRACE_EXPORT_ENABLED` | `false`; opt in explicitly |
| `AI_TRACE_ENVIRONMENT` | `development` or `production`; projects are `appreviewquest-development` and `appreviewquest-production` |
| `AI_TRACE_REGION` | `us` by default; `eu` also supported; arbitrary endpoints are not accepted |
| `AI_TRACE_SAMPLE_RATE` | `0.1`; must be between 0 and 1; use `1` for a deliberate development smoke trace |
| `AI_TRACE_HASH_KEY` | Separate random secret of at least 32 characters; use different keys per environment |
| `LANGSMITH_API_KEY` | Server-side key; never expose in Next.js client configuration |
| `LANGSMITH_WORKSPACE_ID` | Set when required by your LangSmith key/workspace |

Environment configuration is explicit in `apps/api/serverless.ts`; blanket `.env` injection remains disabled. `apps/api/.env.example` documents placeholders only. Existing owner allowlisting and classifier usage quotas still apply. Export configuration problems skip telemetry and log a safe reason rather than break classification.

## Evaluate locally without spending money

From the repository root:

```sh
npm run eval:classification
```

This default **harness-smoke** mode calls no model, database, or LangSmith endpoint. It feeds known answers into the scorer to verify the plumbing. Its perfect fixture scores are explicitly **not model-quality results**, `targetsMet` is null, and production approval is false.

Save that plumbing report if useful:

```sh
npm run eval:classification -- --out /private/tmp/classification-smoke.json
```

To score actual saved predictions, use a JSON envelope with `datasetHash`, `promptVersion`, `schemaVersion`, `model`, and a `predictions` array. Each prediction has `caseId` and an `output` containing the normal classifier fields, including the corresponding `reviewId` from the dataset as `id`. A failed case may instead have an `errorCode`. The live command produces this format automatically. Summaries remain local to synthetic evaluation artifacts; do not substitute customer data casually.

```sh
npm run eval:classification -- --predictions /private/tmp/predictions.json --out /private/tmp/report-v1.json
npm run eval:classification -- --predictions /private/tmp/predictions-v2.json --baseline /private/tmp/report-v1.json --out /private/tmp/comparison.json
```

Comparisons require identical dataset hashes and case lists, and reject harness-smoke baselines. Reports identify prompt/schema/model versions; change version constants when changing the classifier contract or prompt. Dataset changes update the content hash and require a new baseline. Do not edit fixture labels just to make a model pass.

Metrics include:

- **Schema/ID validity:** was the output valid and tied to the correct review?
- **Accuracy:** what fraction of all cases matched the expected label?
- **Precision:** when the model predicts a label, how often is it right?
- **Recall:** how many examples of that label did it find?
- **Macro-F1:** average of each supported label's F1 score, so common labels cannot completely hide poor performance on smaller classes.

Missing, failed, malformed, and foreign-ID outputs count against the full dataset denominator. Unknown or duplicate case IDs reject the prediction file. Per-label support and failed case IDs make errors inspectable. There is no paid LLM judge. Summary factual accuracy remains a human review task in this initial classification benchmark.

Initial targets remain sentiment macro-F1 ≥ 0.90, category macro-F1 ≥ 0.80, priority accuracy ≥ 0.80, and schema/ID validity 100%. A partial live run cannot meet the complete benchmark gate. Scoring a complete prediction file below target exits unsuccessfully for future CI use.

**The labels are proposed synthetic seed labels, not human-labeled ground truth.** `productionGateEligible` remains false even if numeric targets pass. Review categories and priority judgments independently, record a new reviewed dataset version/status, then run the full benchmark before treating it as a rollout gate. Seventy examples are a starting regression set, not a statistically strong production-quality claim.

Suggested label review rubric: category describes the primary complaint; sentiment reflects the reviewer; high priority covers blocked access, data loss, serious billing harm, or device unavailability; medium covers substantial but non-blocking problems; low covers minor, cosmetic, neutral, or resolved issues. Boundary cases such as pricing requests and slow-versus-broken behavior need explicit owner agreement. The current production prompt has not been changed to force these proposed labels.

## Optional live verification — not run in this step

The live CLI does not automatically load `.env`. Supply required variables through your shell or a trusted environment loader. Keep all existing classifier enablement, allowlist, OpenAI key, and monthly ceilings configured, plus:

- `AI_EVAL_ENABLED=true`.
- `AI_EVAL_DB_URI` explicitly pointing to a database named **appreviewquest_evaluation**. Do not use the production database name; the command refuses it.
- `AI_EVAL_ACTOR_UID` matching an explicitly allowlisted evaluation actor.

Run a single case first:

```sh
npm run eval:classification -- --live --max-cases 1 --reserved-token-budget 40192 --predictions-out /private/tmp/predictions-one.json --out /private/tmp/report-one.json
```

The budget must cover the maximum possible attempts: cases × 2 × 20,096 reserved tokens. One case permits at most two model attempts; 70 cases require 2,813,440 reserved tokens. This is a conservative token-admission bound, not expected actual token use or a provider invoice guarantee. The separate evaluation database stores usage accounting only; the CLI does not read customer reviews or write review classifications. Monthly quotas still apply, and calls incur real provider charges. Live reports record the model, cases, versions, and selected reservation allowance.

For a trace visible in LangSmith, explicitly configure export with development environment and sampling rate 1 for that deliberate test. The CLI forces its trace environment to development. Inspect the root and model attempt in the dashboard, confirm empty inputs/outputs, token metadata, and no identifiers/content; then restore sampling. This account-level verification remains pending. It requires a configured account/key, not another hosting deployment.

Evaluation metrics and comparisons are local reports in this step. We have not created hosted LangSmith datasets or experiment dashboards; uploading a reviewed dataset and adding hosted evaluation feedback can follow after label review. Do not mistake SDK serialization tests for a real uploaded trace or the oracle smoke score for live evaluation.

## Cost and rollback

The [current LangSmith pricing page](https://www.langchain.com/pricing), checked 2026-11-09, lists a $0 Developer seat for one user with up to 5,000 base traces per month, then usage charges. This is an ongoing plan allowance, not assumed trial credit. It is not unlimited free tracing. Confirm account retention and usage controls, keep base retention where appropriate, and configure provider-side usage limits before enabling export. Sampling reduces volume but is not a hard account-wide monthly cap, and other projects share account usage.

Offline evaluation and disabled export have **$0 external inference/tracing cost**. Hosting infrastructure is unchanged; local logs, MongoDB usage/run records, and AWS invocation time consume existing resources. Each run summary adds a small database upsert. Live evaluation incurs the existing model's normal inference charges. No LangSmith paid deployment/agent hosting, new database service, or infrastructure upgrade was added.

Set `AI_TRACE_EXPORT_ENABLED=false` to stop remote exports while retaining local audit logs and classification. Keep automatic tracing false. Remove evaluation enablement to stop deliberate live CLI use. No review data migration or cleanup is required to roll back this feature.

## Verification record

- Focused baseline: **205 tests across 24 suites** (98 API, 107 web), including SDK request privacy, failure isolation, retry metadata, export completion, scoring math, file comparison, and live guards.
- API TypeScript check and Node 22 Lambda packaging passed.
- Offline evaluation command ran and saved an explicitly labeled harness-smoke report.
- External calls were mocked in tests. No real LangSmith upload, OpenAI inference, Atlas quota integration, deployment, or production data mutation was performed.
- No web production code changed; the focused web regression suites passed. The broader web-suite failures recorded in Feature 02 remain outside this feature.

After the MongoDB history addition, the focused baseline passes **217 tests across 25 suites** (110 API, 107 web). API type checking, packaging, and the offline evaluation smoke also pass. Tests cover tenant-scoped writes, insert-only retries, privacy, shared deferred/failed status rules, expiry cleanup, and storage/export failure isolation. Real Atlas persistence and cleanup remain deployment verification checks.

Review this feature before continuing to **Feature 05 — Reliable ingestion and embeddings**. Independent seed-label review, live model quality/latency, and a real account trace remain rollout checks.
