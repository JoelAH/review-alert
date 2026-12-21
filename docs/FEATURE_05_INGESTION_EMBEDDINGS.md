# Feature 05 — Reliable review ingestion and embeddings

Implemented locally on 2026-11-09. Owner review and development/Atlas rollout verification remain pending. No production database, infrastructure, or provider settings were changed. OpenAI responses were fake in tests; the optional MiniLM benchmark ran real inference on the local CPU with public model weights. Feature 06 has not started.

## What you are learning

An **embedding** is a list of numbers representing text. Reviews with similar meanings should have similar vectors. This feature prepares and stores those vectors; the next feature will query them with Atlas Vector Search.

The other half is reliability. Collecting the same review twice should not create another review or repeatedly charge for AI work.

```text
Store review → find its stable identity → save/update the canonical review
                                             ↓
                                  mark AI work as pending
                                             ↓
                              create deterministic background jobs
                                             ↓
                           claim a lease → check ownership and budgets
                                             ↓
                       classify / embed → save results → finish the job
```

All of this stays in the existing Lambda backend. Next.js gets additive review schema/types only. No queue service, new server, paid subscription, or additional Lambda was introduced.

## Follow one review

Suppose Google Play returns review `abc123`: “The app freezes after login.”

1. The collector captures the platform ID, text, reported timestamp, rating, source reference, and version when provided.
2. A source identity combines the Mongo tenant, internal app, store, external app, and platform review ID.
3. An atomic source-registry upsert selects the canonical Mongo review ID. Concurrent imports use that same ID.
4. New or edited content is saved with `aiQueuePending: true`. That marker is written with the review, so a crash before job creation can be repaired.
5. The queue creates one job per review/content/profile using a deterministic hash ID. Re-enqueueing does not reset completed or uncertain work.
6. An app worker lease prevents overlapping workers for that app; individual job leases protect each task.
7. The worker rechecks ownership, current text, quotas, storage headroom, and remaining time.
8. It embeds the redacted text, validates the vector, and saves evidence separately from the original review.

Importing `abc123` again with unchanged text skips repeated analysis. Changing only its rating/version updates metadata and reuses the vector. A text edit keeps the review ID and creates work for the new input. Previous vectors become stale. If an email address changes but redaction produces the same embedding text, its vector can be reused.

## Code map

Paths below are relative to the monorepo root.

| File | Responsibility |
| --- | --- |
| `apps/api/src/libs/ingestion/collect.ts` | Shared Google Play, Apple RSS, and legacy Chrome DOM normalization; bounded pages and coverage |
| `apps/api/src/libs/ingestion/identity.ts` | Source identity, canonical text hashes, redaction/normalization, embedding profile |
| `apps/api/src/libs/ingestion/persist.ts` | Atomic source registry, legacy adoption, guarded canonical updates, enqueue intent, latest coverage |
| `apps/api/src/libs/jobs/review-jobs.ts` | Deterministic job IDs, enqueue, leases, state transitions, pilot admission, notification consumption |
| `apps/api/src/libs/jobs/review-worker.ts` | Owner-scoped app worker, classification replay, embedding batches/cache, reconciliation |
| `apps/api/src/libs/jobs/storage-budget.ts` | Explicit DB allocation and measured capacity checks |
| `apps/api/src/libs/jobs/backfill.ts` | One resumable newest-first page of up to 100 stored reviews |
| `apps/api/src/libs/ai/embeddings.ts` | Opt-in configuration and one bounded OpenAI embeddings request with validated indices/usage |
| `apps/api/src/libs/models/review-pipeline.ts` | Additive pipeline collections; native unique `_id` indexes |
| `apps/api/src/functions/updateReviews/update.ts` | Existing authenticated manual path now uses shared ingestion |
| `apps/api/src/functions/schedule/process.ts` | Existing scheduler uses shared ingestion and optionally drains jobs |
| `apps/api/src/libs/services/review-analysis.ts` | Adds content-hash guards so stale classification results cannot overwrite newer text |
| `apps/api/src/libs/ai/{usage,observability,run-history}.ts` | Shared quotas plus embedding-price accounting and metadata-only traces/history |
| `packages/embedding-benchmark` | Optional local CPU experiment, isolated from Lambda code |

## Identity and backward compatibility

The source registry is `review_sources`. Its unique `_id` is a hash of the source identity; it points to a canonical review ObjectId. This avoids depending on a newly deployed unique compound index over a historical collection that may already contain duplicates.

An exact legacy match on tenant/app/reviewer/date/text can be adopted while preserving its ID and classification. Historical duplicates are not deleted. If two distinct platform IDs compete for one legacy row, one keeps that row and the other receives its own ID through a guarded registry update.

Without a platform review ID, the fallback includes reviewer/date/text. This is deliberately conservative: a changed fallback review cannot reliably be identified as an edit. It may become a separate record. We do not invent source IDs, historical versions, timestamps, or review-specific URLs. Existing historical duplicates and fuzzy matches need a separately reviewed reconciliation process.

Original review text stays in the canonical review. Hashing and embedding normalization use copies; vectors and normalized/redacted inputs do not replace the displayed text. Existing quest links survive content changes. New provenance/hash/queue fields are optional in both web and API schemas.

An older reported source timestamp cannot replace a newer snapshot. Canonical writes use compare-and-set conditions, including owner/app and prior content/timestamp. Classification persistence also checks the content hash, including failure-status updates, so an old run cannot downgrade an edited review.

## Collection coverage

The previous scheduled one-day ingestion cutoff is removed. Older reviews in the fetched page are retained. The notification freshness window remains separate.

- Google Play: the installed scraper requests 150 upstream reviews. We retain a whole 150-row page with `paginate: true`, avoiding the old `num: 10` truncation/continuation mismatch.
- Apple: bounded RSS pages, preserving reported IDs/version and trusted Apple source URLs.
- Chrome: the existing legacy HTML approach is retained behind stricter bounds and validation. Redirects are not followed, missing selectors are incomplete coverage, and dates without a supplied year are rejected. This adapter is fragile and **has not been verified against the current live store layout**. It must pass a development smoke test or be replaced before claiming live Chrome coverage.
- Adapter callers can request at most three pages with explicit continuation cursors. Normal collection starts with one recent page; it does not automatically traverse an entire store history.
- `review_ingestion_state` stores the latest check, pages, received/accepted/skipped/changed counts, continuation availability, and partial/failure status. A source failure records a safe code. A function nearing its deadline reports partial coverage rather than claiming every fetched review was persisted.

Defaults remain the scrapers' existing US/English scope. A reported timestamp is stored as provenance (Apple `updated`, Play `date`); that is not a promise that every platform distinguishes creation and edit time. Source URLs can be app-level review references when an individual review URL is unavailable.

The embedding backfill below operates on **already stored reviews**. It is not an automatic full-history import from external stores. No coverage dashboard was added yet; this state is available to backend administration and later UI work.

## Embedding profile and cache

```ts
{
  provider: 'openai',
  model: 'text-embedding-3-small',
  dimensions: 512,
  pipelineVersion: 'review-redacted-nfc-v1'
}
```

The profile hash includes model, dimensions, provider, and pipeline version. The input hash includes that profile plus the exact redacted/NFC/line-ending-normalized text sent to the provider. Bump the pipeline version when changing this policy. A new profile creates separate jobs, evidence, and backfill cursors, allowing controlled model migration without rewriting canonical IDs.

Each evidence record retains its source review/tenant/app, profile, input hash, canonical source hash, vector, status, rating/category/date/version, and source reference. Vector arrays are excluded from normal Mongoose projections. Vector indexes and a semantic search endpoint are deliberately left to Feature 06.

The worker coalesces identical inputs inside a batch and reuses existing same-tenant/app/profile vectors for other matching inputs. Each review still has its own evidence/source reference. Local 384-dimensional vectors are never mixed with the hosted 512-dimensional profile.

OpenAI supports shortened third-generation embeddings. Using 512 rather than the default 1,536 dimensions reduces storage/network needs; it does **not** lower the per-input-token price and retrieval quality must still be evaluated. See the [embedding guide](https://developers.openai.com/api/docs/guides/embeddings) and [model reference](https://developers.openai.com/api/docs/models/text-embedding-3-small).

A small native HTTP adapter is used here because we need actual usage and response-index validation; LangChain's current `embedDocuments()` returns vectors alone. Existing classification still uses LangChain. The adapter uses a fixed provider endpoint, 15-second timeout, float output, and no automatic HTTP retry. It rejects missing/duplicate/out-of-range indices, wrong dimensions, non-finite or all-zero vectors.

Limits are 32 review jobs per embedding pass, at most 32 distinct provider inputs, 25,000 aggregate input-token admission bound, and 8,000 per input. The bound uses UTF-8 bytes plus headroom, not an exact tokenizer. Empty/oversized input is rejected rather than silently truncated. Provider-reported usage settles shared global/tenant/actor quotas using the embedding rate; unreported/ambiguous usage retains the full reservation.

## Durable jobs and safe retries

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> leased: atomic claim
    deferred --> leased: retry time reached
    leased --> pending: expired before call
    leased --> obsolete: removed app/review or changed input
    leased --> failed: invalid input
    leased --> done: valid cached result
    leased --> calling: fenced transition
    calling --> done: results committed
    calling --> obsolete: source/access changed
    calling --> uncertain: crash / ambiguous outcome
    calling --> deferred: proven no provider attempt
    uncertain --> done: reconcile committed result
```

One app worker runs at a time under a five-minute lease; its work budget is at most 270 seconds. Jobs have individual five-minute leases and tokens. Every transition checks tenant/app, state, token, and expiry. A stale worker cannot take over a new lease.

The canonical enqueue marker repairs a crash between saving a review and creating jobs. Expired pre-call leases are reclaimable. An expired `calling` job is held uncertain, because replaying it could bill twice. Persisted review/evidence results can reconcile such jobs without another model call.

Classification errors carry an internal observed provider-attempt count. Only a proven zero-attempt failure can be safely deferred after entering the calling stage. In particular, a usage-database failure during **post-call settlement** must not cause another paid attempt. Existing classification's explicitly budgeted provider retries remain bounded; embeddings have no automatic provider retries.

This is conservative at-most-once replay policy, not a distributed exactly-once guarantee from the provider. A process dying after the provider responds but before results are stored can leave work requiring operator reconciliation. Do not clear uncertain jobs or refund their reservations blindly. Terminal job IDs and pilot slots are retained for idempotency rather than automatically expired like operational run history.

## Notifications

Manual imports and historical backfills do not create notification intent. Scheduled collection creates intent only for genuinely new, recent reviews. Classification consumes a canonical notification marker atomically before delivery, and jobs finish before the notification callback, preventing retries or edits from repeatedly emailing the owner.

The existing 24-hour freshness rule is checked again at delivery. Ingestion itself no longer discards older reviews. Delivery is one attempt: an email may be lost if the process fails after consuming intent. Exactly-once email delivery and a durable delivery outbox remain separate workflow work; this change does not claim to solve them. The administrative worker CLI intentionally sends no notifications.

## Collections and capacity

| Collection | Purpose |
| --- | --- |
| Existing `reviews` | Canonical content, existing labels/quests, optional provenance/hash/enqueue/notification fields |
| `review_sources` | Atomic source identity → canonical review ID |
| `review_ingestion_state` | Latest bounded source coverage per tenant/app |
| `ai_jobs` | Owner-scoped durable classification/embedding jobs |
| `ai_evidence` | Versioned vectors and source metadata |
| `ai_backfills` | Scoped keyset cursor, snapshot cutoff, and lease |
| `ai_pipeline_control` | Atomic pilot-slot admission and app-worker leases |
| Existing `ai_usage` / `ai_runs` | Shared quotas and 30-day operational model-run history |

No new indexes are created automatically. Native `_id` indexes enforce source/job uniqueness. At larger volume, add reviewed tenant/state/expiry/cache indexes; current bounded pilot queries are not evidence of production-scale performance.

Pilot ceilings are 10,000 lifetime job IDs and 5,000 evidence slots globally. Slot admission is atomic and idempotent. Slots remain conservatively allocated after failures/deletion until controlled reconciliation; these are not automatically recurring monthly allowances.

`AI_EMBEDDING_MAX_DB_BYTES` is an **explicit operator allocation**, not an assumed Atlas tier. Actual `dbStats` logical data plus index size is checked. Backfills pause at 70%; optional vector writes pause at 80%, with incoming-row headroom. If statistics are unavailable, work fails closed before the provider call. This check is not a transactional lock on all database growth and does not establish the provider's actual billable storage metric.

The actual Atlas tier, free capacity, vector-index permissions, and live search support remain unverified and are Feature 06 rollout gates. No cluster upgrade was requested or performed. Canonical review ingestion continues independently of optional embedding limits; existing SaaS data growth still needs monitoring.

## Commands and configuration

Defaults in `apps/api/.env.example`:

```env
AI_REVIEW_JOBS_ENABLED=false
AI_EMBEDDINGS_ENABLED=false
AI_EMBEDDING_MAX_DB_BYTES=
AI_BACKFILL_ENABLED=false
AI_WORKER_ENABLED=false
```

When jobs are off, the existing inline classifier path remains, using the shared ingestion and hash guards. When enabled, manual requests collect/enqueue; existing scheduled Lambda invocations drain bounded batches. The scheduler still runs every two hours. No SQS or separate always-on worker was added, so processing latency/throughput reflect that schedule. The local worker command provides an explicit development/admin pass when needed.

The existing owner UID allowlist, model flags, API key, global/tenant/actor token limits, request limit, optional USD ceiling, tracing privacy controls, and Firebase manual-route authorization remain in force. Workers read actor UID/app membership from current Mongo user records, not job/model-provided identity. Backfill/worker flags are CLI-only and are not injected into Lambda.

Commands below do not automatically load `.env`. Use deliberately exported development variables or a trusted environment loader. Never point an experiment at production accidentally.

```sh
# Queues at most one 100-review page; requires AI_BACKFILL_ENABLED=true,
# jobs/embeddings enabled, an allowlisted owner, and an explicit DB allocation.
# IDs are Mongo user and internal app ObjectIds, NOT Firebase/store IDs.
npm run backfill:reviews -- MONGO_USER_ID INTERNAL_APP_ID

# One app worker pass; requires AI_WORKER_ENABLED=true and normal AI policies.
# This can make paid provider calls if their flags/credentials/quotas are enabled.
npm run work:reviews -- MONGO_USER_ID INTERNAL_APP_ID
```

Backfill order is newest first by `(date, _id)`, with an initial cutoff and a durable cursor. One invocation processes at most 100 rows. Repeating a page after interruption safely re-enqueues deterministic jobs and reuses evidence. Concurrent backfill invocations use a separate lease. New ingestion has its own enqueue intent, independent of this cutoff. Changing the profile creates a separate cursor; do not reset a completed cursor just to force paid generation.

## Optional local-model comparison

The separate dev workspace pins Transformers.js **4.3.2** and `Xenova/all-MiniLM-L6-v2` revision **751bff37182d3f1213fa05d7196b954e230abad9**, using q8 weights, CPU, mean pooling, normalized 384-D vectors. Both tokenizer and weights use the pinned revision. It is not imported into Lambda or Next.js code.

```sh
# Explicitly allow the initial public model download; no hosted AI inference.
npm run benchmark:embeddings -- --cache-dir /private/tmp/appreviewquest-minilm-cache --out /private/tmp/minilm.json --allow-download

# Subsequent run from cached files, with remote downloads disabled.
npm run benchmark:embeddings -- --cache-dir /private/tmp/appreviewquest-minilm-cache --out /private/tmp/minilm-offline.json
```

The committed [benchmark artifact](benchmarks/FEATURE_05_MINILM.json) records a real cached CPU run over 12 synthetic English reviews and six proposed relevance queries: Recall@3 **0.917**, model load about **122 ms**, inference about **22 ms**, RSS about **175 MiB** on this machine. These are tiny, machine-dependent measurements with unreviewed relevance labels, not production or multilingual quality claims.

`--hosted-vectors FILE` compares a saved hosted profile against the identical dataset hash. The file must identify `text-embedding-3-small`, 512 dimensions, and vectors in reviews-then-queries order from `compare.mjs`. Each model is ranked in its own vector space. The command never calls a hosted provider. No real hosted-vector comparison was run, and the report explicitly says `hostedComparison: null`.

See the [model card/revision history](https://huggingface.co/Xenova/all-MiniLM-L6-v2/commits/main) and [Transformers.js configuration](https://huggingface.co/docs/transformers.js/api/env). The benchmark uses explicit model/tokenizer loaders and a revision-specific cached path for offline use. No model binary is committed.

Prefer the inexpensive hosted profile initially for Lambda operation; running a local model as a production service would require compute availability, memory/cold-start testing, and multilingual retrieval evaluation. Free local inference does not imply free always-on hosting.

## Cost and deployment considerations

The checked [OpenAI model reference](https://developers.openai.com/api/docs/models/text-embedding-3-small) lists **$0.02 per million input tokens** for standard embedding requests. For illustration, 5,000 reviews averaging 200 input tokens would be roughly **$0.02** for one embedding pass, excluding other AI calls. No free inference tier or promotional credit is assumed. Actual usage determines charges; unchanged/profile-matching inputs reuse vectors.

There is no new fixed hosting subscription. AWS execution and MongoDB operations/storage consume existing account resources; their available free allowances and current costs were not verified here. Vectors, jobs, indexes, and canonical reviews can make database storage/throughput the first bottleneck rather than embedding inference cost.

The local benchmark adds native **dev-only** dependencies. npm also re-resolved shared transitive `@emnapi/runtime`, `detect-libc`, and `semver`; both application builds are checked. For independent deployments, use the relevant workspace install/build scope so the benchmark is not installed as an application runtime, for example `npm ci --workspace @appreviewquest/api --include-workspace-root=false` or the equivalent web workspace command. Verify the actual hosting provider's monorepo settings before changing deployment configuration.

## Verification and remaining rollout checks

Recorded results: **250 passing focused tests across 29 suites** (143 API, 107 web), plus **22 real local MongoDB integration scenarios** with fake providers. API type checking, web production build, Node 22 API packaging, and both packaged-handler imports passed. Packages contain neither model weights nor the local benchmark dependency. The temporary MongoDB server was stopped after verification.

The focused baseline, API type check, web production build, Node 22 Lambda packaging, and packaged-handler initialization are checked locally. The integration runner starts from an explicitly named local test database and fakes all provider responses, while exercising real MongoDB writes and conditional updates. It covers concurrent identity/adoption, tenant isolation, outbox repair, leases/fencing, quota/capacity denial, real LangChain serialization, one-time notification intent, version changes, cache reuse, batching, and post-call settlement failure.

```sh
# Requires an isolated local MongoDB server. Refuses remote hosts, credentials,
# and other database names. Clears ONLY the named test DB's pipeline collections.
FEATURE05_TEST_URI=mongodb://127.0.0.1:27953/appreviewquest_feature05_test npm run test:integration:reviews
```

The broader web-suite failures recorded in Feature 02 remain outside the focused baseline. Fake-provider integration checks do not verify account access, live provider behavior, scraper compatibility, Atlas limits, or vector retrieval quality. Classification label review/live evaluation from Feature 04 remains pending.

Before rollout: verify live store adapters and actual DB headroom, configure the owner cohort and quotas, pause/drain old ingestion writers for a controlled cutover, deploy both backend collection paths together, and validate in a development environment. Mixed old insert-only and new registry-based writers can still create historical duplicates. Do not auto-delete them.

Rollback optional AI processing by disabling jobs/embeddings. Keep canonical ingestion/deduplication and customer records. Preserve source mappings, uncertain jobs, usage reservations, and cached evidence for controlled recovery. Removing the registry and restoring old insert-only writers would reintroduce duplication. No backfill or deployment was run against application/production data here.

Review this feature before starting **Feature 06 — Atlas semantic review search**.
