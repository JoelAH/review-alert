# Feature 06F — Run the search test against appalert_test

## Purpose

Check whether the real embedding provider, vector index, and backend retrieval work together using fake reviews in the owner's isolated `appalert_test` database. This reuses the existing Atlas cluster. It does not require a second hosting plan, although test data/indexes share the cluster's storage and search-index limits.

The production database name/configuration remains unchanged. The CLI connects using an explicit evaluation URI and overrides the database to exactly `appalert_test` before any application-model operations. No deployment is needed.

## Current result — 2026-11-11

- A read-only connection to **appalert_test succeeded** using the existing credentials.
- The guarded runner is implemented; **263 API tests** and API TypeScript checking pass, including 16 new guard/fixture tests.
- The initial attempt failed on model access. After the owner updated the key/access locally, the model lookup succeeded (200), and preparation created two synthetic owners, 18 source reviews, 19 evidence vectors, and the READY/queryable vector index in this test database.
- Actual vector ingestion coverage and all 30 direct-backend evaluation cases ran successfully. [Saved real Atlas results](benchmarks/FEATURE_06F_ATLAS_RESULT.json) contain rankings/settings and scores, without vectors, credentials, connection hostnames, or real customer data.
- Across the 27 labeled positive cases, Recall@6=1 and MRR@6=1. No foreign-app/tenant, stale, deleted, unknown, or metadata-invalid evidence was returned, and the expected access denial passed.
- The **original** expected-empty score was 0.5: the unknown version produced no results, but the unrelated Bluetooth question returned nearest reviews. That saved baseline remains unchanged. A subsequent [score-filter refinement](FEATURE_06F_SCORE_FILTER.md) uses a pilot floor of 0.69, selected from saved vectors. Its cached-only Atlas rerun has expected-empty accuracy=1, Recall@6=1, MRR@6=1, no policy violations, and **diagnosticTargetsMet=true**. **productionGateEligible remains false**: the same unreviewed synthetic fixture was used for calibration and verification.
- Successful embedding batches used **198 review tokens + 175 question tokens = 373 input tokens**, estimated **$0.00000746** at the configured rate. The final question batch had an explicit 1,500-input-token cap; its conservative admission bound was 1,492. These are successful-call estimates, not an invoice. The earlier failed attempt's billing remains unknown/conservatively reserved.
- The owner requested minimal credit use. Paid testing stopped after this single successful pass; no paid parameter tuning, repeated experiments, or LLM judging followed. Cached vectors remain available for reuse.

Next action: independently review relevance labels/held-out cases before generalizing the cutoff. The refinement required no new model calls and did not change the provider, 512-dimensional profile, index, or data. No production data, rollout configuration, or deployment changed. The browser/Firebase/deployed Lambda path still has not been tested end to end.

## How the runner works

`apps/api/src/evaluation/retrieval-live.ts` provides three explicit modes:

| Mode | Work performed |
| --- | --- |
| `--check` | Read-only ping and test-index status; no inference |
| `--prepare` | Embed/cache synthetic review texts, insert fixture records, create the expected vector index if absent |
| `--run` | Check index readiness and actual ingestion coverage, embed/cache questions, invoke the real backend retrieval function, score/save rankings |

Preparation is additive and idempotent: it uses fixture markers and insert-only upserts, not deletes or blanket resets. It refuses unrelated records in its users/reviews/evidence/vector-cache collections. It refuses an incompatible existing named index instead of replacing it. Do not point this runner at a test database containing unrelated application data.

The fixture has two synthetic owners, three apps, 18 canonical reviews, and 19 evidence rows. One indexed source is deliberately edited and another is absent, allowing the backend's live-source checks to reject stale/deleted evidence. A foreign tenant/app tests isolation.

Vector index management uses the existing definition and [MongoDB's Node driver index APIs](https://www.mongodb.com/docs/drivers/node/current/indexes/). If the Atlas tier/role disallows programmatic creation or available index slots are exhausted, preparation stops. Resolve that specific issue in Atlas; the runner does not upgrade infrastructure or change roles.

The runner checks that every synthetic evidence record can actually be retrieved by its own vector before scoring. `READY` alone is insufficient evidence of completed search ingestion. It does not wait indefinitely or make automatic paid retries. If ingestion is pending, wait for the index and rerun; cached embeddings are reused.

## Configuration

Add evaluation-only values locally, without changing `DB_URI`:

```dotenv
AI_RETRIEVAL_EVAL_ENABLED=true
AI_RETRIEVAL_EVAL_DB_URI=YOUR_EXISTING_CONNECTION_URI
```

The evaluation URI can retain the existing authentication options/credentials. The code always selects `appalert_test` through the connection's `dbName` option and asserts the resulting database name. It has no fallback to `DB_URI`. These two administrative settings are not injected into Lambda.

## Commands

Run from the monorepo root after setting evaluation-only environment values. The existing root npm script forwards to the API workspace, whose CLI loads its local `.env`.

Read-only check:

```sh
npm run eval:retrieval:live -- --check --database appalert_test
```

Prepare synthetic data and the index, permitting at most 10,000 conservatively bounded input tokens for this invocation:

```sh
npm run eval:retrieval:live -- --prepare --database appalert_test --max-input-tokens 10000
```

After the index is ready:

```sh
npm run eval:retrieval:live -- --run --database appalert_test --max-input-tokens 10000 --out /private/tmp/retrieval-live-result.json
```

The output file contains `{ predictions, report }`. Its predictions use the 06E file format and can be extracted for later offline comparisons. Output creation is exclusive/private; use a new filename on a rerun. A failed run can leave an empty reserved output file; the runner will not silently overwrite it on the next attempt.

To forbid inference completely and reuse cached vectors:

```sh
npm run eval:retrieval:live -- --run --cached-only --database appalert_test --out /private/tmp/retrieval-cached-result.json
```

This mode rejects a supplied paid token budget and stops with `CACHED_VECTOR_REQUIRED` if anything is missing. The verified score-floor rerun also supplied a blank provider key in its process. No new embeddings or usage reservations were made.

## Costs and safeguards

- Only `appalert_test` is accepted. Models use that database, with automatic index/collection startup creation disabled.
- Every paid mode requires an explicit positive input-token cap, at most 20,000. Missing/invalid arguments fail before connecting.
- Existing embedding adapter, usage reservations/settlement, and safe operation history are reused. No automatic model retry; ambiguous failure keeps conservative usage accounting.
- The synthetic evaluation has a separate ledger in its test database: monthly global/tenant/user ceilings of 100,000 tokens, 1,000 requests, and a global estimated USD ceiling of $0.01. These are test-process settings, not production limits. Per-run caps remain the tighter controls for this small dataset.
- Review/query vectors are cached by the same normalized/redacted input hash and profile. Reruns reuse cached vectors. No large files or model weights are added.
- One seed batch has 19 inputs. One question batch has 29 inputs; the expected-denial case needs no separate query embedding. Successful initial setup/evaluation normally needs two provider requests, subject to provider availability.
- Existing 512-dimensional `text-embedding-3-small` profile stays unchanged. Any pricing estimates remain estimates; actual failed-call billing was not determined.
- Pilot allowlist/flag overrides exist only in this standalone process for synthetic internal-service calls. Web/API environment files and production rollout flags are unchanged. Automatic/raw LangSmith tracing and trace export are disabled for this runner.

## What a successful result will and will not prove

A successful run will exercise real `$vectorSearch`, app/tenant filters, original-source hydration/hash checks, deduplication, and the 30-case scorer. The report is labeled `synthetic-corpus-direct-backend`. Missing/failed requests remain visible in the scores.

It will not verify Firebase authentication, the browser, a deployed Lambda invocation, production performance, or independently reviewed relevance labels. Production approval remains false. Atlas tier/storage/index slots still require explicit verification; a successful database connection does not establish those limits.

Nearest-neighbor retrieval can return weakly related reviews for an unrelated question. The original no-evidence case exposed this; the measured pilot score floor now rejects it. This does not prove all unrelated queries will be rejected. Keep the original result and calibration evidence, and validate with independently reviewed examples before broad rollout.

No cleanup/drop command is provided. Production records, settings, infrastructure, and deployment are outside this runner's scope.
