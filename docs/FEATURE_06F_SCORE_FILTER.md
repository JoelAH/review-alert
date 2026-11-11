# Feature 06F refinement — Reject weak search matches

## What changed

Search previously returned the nearest reviews even for an unrelated question. It now drops candidates below a backend-configured minimum similarity score. If no candidates survive all checks, the UI says **“No sufficiently relevant reviews found.”**

The filter does not ask an LLM to judge results. No new model calls were used to investigate, implement, or verify this change.

## Why 0.69?

We read the already saved synthetic vectors from `appalert_test` and calculated cosine similarities locally. MongoDB's cosine score maps cosine similarity into the 0..1 range: `(1 + cosine) / 2`. It is a similarity measure, not a confidence probability. See [MongoDB score documentation](https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/).

| Observation in this fixture | Score |
| --- | --- |
| Lowest labeled relevant review | 0.711118 |
| Strongest match for the unrelated Bluetooth question | 0.663142 |
| Selected pilot minimum | **0.69** |

The chosen value lies between the observed scores. [Calibration evidence](benchmarks/FEATURE_06F_SCORE_CALIBRATION.json) records the dataset/profile, method, and limits without storing vector values.

This is a **pilot calibration**, not a universal relevance rule. The fixture has only one unrelated-topic negative question, and its labels await human review. We used the same dataset to choose and verify the floor; this is not independent validation. Other queries, languages, products, or embedding profiles may need a different value and can still produce false positives/negatives.

## Code to understand

In `apps/api/src/libs/search/settings.ts`:

```ts
minScore: 0.69,
revision: 'canonical-min-score-v2',
```

`reviewRetrievalSettings()` reads an optional **server-only** override:

```dotenv
AI_SEARCH_MIN_SCORE=0.69
```

It must be a finite number from 0 to 1. Invalid/empty configuration fails closed. The question-search service checks it before spending embedding tokens. The API does not accept `minScore` from the browser or an LLM. The Serverless configuration includes the same default for a future authorized deployment; production was not deployed or reconfigured here.

In `apps/api/src/libs/search/retrieve-reviews.ts`:

```ts
const { minScore } = reviewRetrievalSettings();
// Later, while validating indexed hits:
typeof hit.score === 'number' && Number.isFinite(hit.score) &&
hit.score >= minScore && hit.score <= 1
```

The backend discards weak hits before loading source text. Tenant/app filters still apply inside `$vectorSearch`, and surviving hits still pass the live evidence, content-hash, deletion, metadata, and final ownership checks. No authorization check was replaced by the similarity floor.

No index rebuild, re-embedding, package, or additional paid infrastructure is needed. The floor does not reduce the cost of embedding a new question; it controls which retrieved reviews are returned.

## Verification without AI credits

We added an explicit no-inference mode:

```sh
npm run eval:retrieval:live -- --run --cached-only --database appalert_test --out /private/tmp/retrieval-cutoff-check.json
```

If any review/question vector is missing, this mode stops before usage reservation or provider access. It cannot silently generate new embeddings. The actual verification also ran with `OPENAI_API_KEY` blank in the test process.

The [real cached-only Atlas result](benchmarks/FEATURE_06F_SCORE_FLOOR_RESULT.json) records:

| Metric | Original run | With floor |
| --- | --- | --- |
| Recall@6 across 27 labeled positive cases | 1 | 1 |
| MRR@6 across those cases | 1 | 1 |
| Expected-empty accuracy (two cases) | 0.5 | 1 |
| Expected access-denial accuracy | 1 | 1 |
| Evidence-policy violations | 0 | 0 |
| New model calls for this refinement | — | **0** |

Both expected-empty cases now return no reviews, and all labeled relevant reviews remain retrievable. `diagnosticTargetsMet=true` for this fixture; `productionGateEligible=false` remains unchanged. Precision@6 stays approximately 0.216 because it divides relevant hits by six even when fewer reviews are returned. Do not interpret it as the fraction of returned reviews that are correct.

The original failing baseline is preserved at [FEATURE_06F_ATLAS_RESULT.json](benchmarks/FEATURE_06F_ATLAS_RESULT.json). Its no-cutoff settings remain valid for offline comparisons. New settings hashes include the minimum score and revision, including runtime overrides.

Local checks: **279 API tests**, API TypeScript checking, **14 focused search UI tests**, and placeholder-only Node.js 22 Lambda packaging pass. New cases cover cutoff boundaries/overrides, invalid configuration before paid work, caller override rejection, old-baseline compatibility, and cached-only refusal of provider fallback.

No production connection, data changes, deployment, or new index was performed for this refinement. The Atlas rerun only read the isolated test database; results/calibration artifacts were saved locally in the repository.

## Rollback and remaining work

An explicit backend `AI_SEARCH_MIN_SCORE=0` restores the prior nearest-neighbor behavior on an authorized rollout; existing ownership/current-source checks remain active. Values near 1 can hide useful reviews. Recalibrate after an embedding-model/pipeline change rather than copying this value unquestioningly.

Independent label review, held-out quality checks, and browser/Firebase/deployed Lambda integration remain unverified. No further paid tests were run, respecting the owner's credit constraint.
