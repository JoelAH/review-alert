# Feature 03 — LangChain classification and safeguards

Completed locally on 2026-11-08. Awaiting owner review; classification is disabled by default. No deployment, live model call, production database change, or new hosting service occurred. Feature 04 has not started.

## What you are learning

LangChain wraps the model connection and structured response handling. It does not authorize requests, enforce database ownership, or control spending by itself. Those controls live in our backend code, outside the model.

This feature replaces the direct OpenAI classifier while keeping sentiment, category, priority, and summary outputs. Classification remains one bounded operation; a LangGraph agent would add complexity without helping this task. RAG, embeddings, agents, and LangSmith come in later features.

```mermaid
flowchart TD
    W[Web server action: HttpOnly session] --> H[Manual Lambda: verify Firebase session]
    H --> O[Resolve Mongo user and authorize every requested app]
    S[Existing two-hour scheduler] --> C[Collect and save reviews as pending]
    O --> C
    C --> A[Build server-derived tenant / actor / app context]
    A --> V[Validate inputs and owner rollout policy]
    V --> Q[Reserve global / tenant / user usage in MongoDB]
    Q --> L[LangChain ChatOpenAI: strict structured output]
    L --> R[Settle reported usage and validate all result IDs]
    R --> D[Write using review ID + Mongo user ID + app ID]
    D --> N[Existing dashboard / scheduled notifications]
    V --> F[On failure: preserve reviews, safe status and error code]
    Q --> F
    L --> F
    R --> F
```

For example, “The app freezes after login” is stored first. The classifier receives its ID and redacted text, returns the existing four analysis fields, and the backend verifies that the result belongs to that exact submitted batch before writing it. A model-returned foreign ID cannot select another review for an update.

## Code to read, in order

Paths are relative to the monorepo root.

1. `apps/web/src/actions/onSaveApp.ts`: forwards the server-side session cookie as a Bearer credential alongside the existing API key. The credential is not returned to browser code.
2. `apps/api/src/libs/security/auth.ts`: verifies the Firebase session with revocation checking. Firebase UID identifies the actor; the Mongo user ObjectId identifies the current account's tenant. They remain different identifiers.
3. `apps/api/src/functions/updateReviews/{handler,schema,update}.ts`: authenticates before database access, validates 1–10 unique app IDs, and checks ownership of all requested apps before collecting any reviews.
4. `apps/api/src/functions/schedule/{handler,process}.ts`: retains existing collection and notification behavior, supplies server-derived ownership context and the Lambda deadline, and cleans up old usage buckets.
5. `apps/api/src/libs/services/review-analysis.ts`: shared analysis/persistence boundary. Only successfully persisted classifications reach scheduled notifications. Updates include `_id`, `user`, and `appId` filters.
6. `apps/api/src/libs/services/classify.ts`: validates, batches, checks deadlines, reserves usage, calls the provider, settles usage, and verifies results. Its internal signature now requires identity context; callers were updated together.
7. `apps/api/src/libs/ai/{classification-schema,config,provider,usage,errors}.ts`: schemas, rollout policy, LangChain integration, MongoDB admission accounting, and safe errors.
8. `apps/api/src/libs/models/ai-usage.ts`: the new additive `ai_usage` collection. Web/API review schemas now preserve optional `summary`, `analysisStatus`, and `analysisErrorCode` fields.

## Model and package choices

The API pins `@langchain/core@1.3.5`, `@langchain/openai@1.8.2`, and `zod@4.6.7`. Firebase Admin reuses `12.4.0`, already present in the workspace lockfile. Direct OpenAI usage is replaced by the LangChain integration; the underlying OpenAI SDK remains transitive. A clean offline `npm ci` verified lockfile installation.

The configured replacement candidate is **GPT-6 Luna**, using the Responses API with reasoning disabled, strict JSON Schema, a 4,096-token output limit, `store: false`, and no hosted tools. See the [official model reference](https://developers.openai.com/api/docs/models/gpt-6-luna), [structured output documentation](https://developers.openai.com/api/docs/guides/structured-outputs), and [LangChain integration](https://docs.langchain.com/oss/javascript/integrations/chat/openai). Current API compatibility was checked; account availability, live latency, and classification quality were not measured. Those are rollout gates, not claims of a production-ready model evaluation.

The provider tests run the real LangChain/OpenAI SDK against a fake HTTP response. They verify request shape and usage parsing without sending review data or incurring inference charges. LangSmith may be present transitively, but tracing is explicitly disabled until Feature 04 adds privacy controls.

## Validation and resource limits

- At most 100 reviews per analysis invocation, 10 per model batch; oversized singleton inputs are rejected before any model call. Text is capped at 4,000 characters.
- Strict enums and fields, exactly one result per input, no duplicate/missing/foreign IDs, and summaries limited to 300 characters. Results are reordered to match the submitted IDs.
- Only review IDs and best-effort redacted text go to the model. Email addresses, recognizable API keys, and Bearer tokens are removed; this is not comprehensive PII detection.
- Reviews are untrusted data. The prompt describes that boundary, while schemas, exact-ID checks, and scoped database writes enforce it. The classifier has no executable tools or database access.
- Each attempt has a 20-second timeout. Only explicit 429/5xx responses permit one additional attempt; SDK retries are disabled. Ambiguous transport failures and invalid output do not trigger repair calls.
- Deadline checks before and after usage admission leave response/persistence headroom. The manual Lambda has a 28-second timeout, so larger requests may be deferred rather than completed synchronously.
- Errors stored or logged by the new analysis boundary contain safe codes, not raw provider responses, prompts, or credentials.

Statuses are `pending`, `classified`, `failed`, and `deferred`. Disabled policy, exhausted quota, unavailable accounting, or insufficient time defer analysis. A failed later batch does not downgrade previously classified records. Raw reviews remain stored.

## Usage accounting and cost

`ai_usage` has UTC monthly buckets for global, Mongo tenant, and a hashed Firebase actor UID. Each attempt reserves its full 16,000-input plus 4,096-output token ceiling before contacting the provider. Reported usage settles the reservation afterward. Missing usage or ambiguous billing leaves the full reservation charged locally.

Admission uses conditional atomic MongoDB updates and the native unique `_id` index. The three bucket updates are sequential, with conditional compensation on admission failure; this is not a multi-document transaction. If compensation fails, accounting remains conservatively high. Settlement is conditional on a reserved state, preventing duplicate refunds. Canceled admissions retain their request count to bound reservation metadata, and the configurable request limit is capped at 10,000 per bucket.

The input preflight uses UTF-8 bytes plus schema/framing headroom, not an exact model tokenizer. Token and dollar accounting are application admission estimates; they are not a guarantee of the provider's final invoice. Configure provider-side spending controls as well when enabling calls.

The current standard-rate estimate is $0.10 per million input tokens and $0.50 per million output tokens, from the model reference above. For illustration, 1,000 calls averaging 2,000 input and 500 output tokens would cost about **$0.45**, excluding retries. No free inference tier is assumed. The optional local USD ceiling uses these rates and must be updated if pricing changes.

This feature adds no queue, server, database cluster, or paid subscription. It reuses Lambda and MongoDB; incremental storage, database operations, and invocations still consume existing allowances. Actual Atlas tier, capacity, and AWS free allowances remain unverified. Usage records expire logically after 90 days and are removed by the existing scheduler; a stopped scheduler delays cleanup. No TTL index or production migration was applied.

## Configuration and rollout checks

Use `apps/api/.env.example` as the reference; real credentials belong only in app-local ignored environment files or deployment configuration.

| Setting | Behavior |
| --- | --- |
| `AI_CLASSIFICATION_ENABLED` | Defaults to false; enabling also requires the actor allowlist |
| `AI_OWNER_UIDS` | Comma-separated Firebase UIDs; no broad tenant rollout yet |
| `AI_CLASSIFICATION_MODEL` | Defaults to `gpt-6-luna`; other values fail closed pending evaluation |
| `AI_MONTHLY_GLOBAL_TOKEN_LIMIT` | Required positive monthly global token ceiling when enabled |
| `AI_MONTHLY_TENANT_TOKEN_LIMIT` | Required positive monthly tenant token ceiling when enabled |
| `AI_MONTHLY_USER_TOKEN_LIMIT` | Required positive monthly actor token ceiling when enabled |
| `AI_MONTHLY_REQUEST_LIMIT` | Defaults to 1,000 per bucket; maximum 10,000 |
| `AI_MONTHLY_GLOBAL_USD_LIMIT` | Optional estimated global USD ceiling; no dollar limit is assumed |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Manual Lambda only; same Firebase project as the web app |
| `LANGSMITH_TRACING`, `LANGCHAIN_TRACING_V2` | False at this stage; enabled values reject classification configuration |

Each relevant token ceiling needs room for a full **20,096-token reservation** to admit even one attempt. This is more conservative than typical actual usage. Monthly request limits also count rejected/uncertain attempts as described above.

Before any production enablement:

1. Evaluate the candidate on human-labeled reviews and check account access/latency in Feature 04 with an explicit inference allowance.
2. Exercise reservation admission, concurrent attempts, compensation, settlement, and cleanup against an isolated real MongoDB database. Current unit tests simulate interleavings; they are not real Atlas integration tests.
3. Configure the manual Lambda's Firebase credential and verify valid, revoked, and foreign-app sessions in a development deployment. API-key-only clients now receive 401 and must supply a verified session. Next.js forwards it server-side.
4. Check the generated artifacts, environment configuration, and deployment-provider settings. Make an explicit deployment decision; no deployment was performed here.
5. Enable only the owner account with configured quotas, then inspect successful output and usage records. Broader Pro rollout remains a separate decision.

Serverless v3 retains `nodejs20.x` only as a supported configuration-schema placeholder. CloudFormation resource extensions produce **nodejs22.x** for both functions and esbuild targets Node 22. `apps/api/scripts/check-package.cjs` rejects generated artifacts with another runtime. Generated packages exclude `.env` files; resolved deployment configuration can still contain secrets and must stay ignored.

## Verification

| Check | Result |
| --- | --- |
| `npm run test:baseline` | 189 tests, 22 suites passed: 82 API and 107 focused web tests; no TODO assertions |
| API `tsc --noEmit` | Passed |
| `npm run build:web` | Passed |
| `npm run build:api` | Passed; both generated Lambdas verified as Node 22 |
| Packaged handler imports | Both passed without external calls |
| Packaged manual handler with invalid body | Rejected with 400 before auth/DB/model access |
| Clean offline `npm ci --ignore-scripts` | Passed in an isolated temporary workspace |

Coverage includes real SDK request serialization with fake HTTP, output membership checks, invalid schemas, owner policy, quota interleavings/idempotent settlement, separate retry reservations, deadline exhaustion, owned persistence, Firebase revocation checking, and server-only session forwarding. External services are mocked; these checks make no production/model requests.

The broader web suite has known failures recorded in Feature 02. The focused result does not establish that the entire web suite passes.

## Remaining limits and rollback

The existing collectors' deduplication, limited history, source identity gaps, and subscription/model inconsistencies remain for their planned features. Manual forwarding still uses the existing fire-and-forget pattern. Pending/deferred reviews do not yet have an automatic replay worker; durable ingestion, retries, and backfill arrive in Feature 05. No schema rewrite or historical data migration occurred.

Disable `AI_CLASSIFICATION_ENABLED` to stop new calls and retain newly collected reviews as deferred. Keep ownership verification and validation when rolling back analysis behavior. Do not restore the retired model. Already incurred calls are not refunded by changing flags.

The next feature is **Feature 04 — LangSmith tracing and initial evaluation**: protect trace data, build a small human-labeled dataset, and compare the candidate's quality and cost. Stop here for owner review before starting it.
