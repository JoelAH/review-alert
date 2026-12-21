# Feature 06E — Check whether search finds the right reviews

## The idea

An evaluation compares **what search returned** with **which reviews we expected it to find**.

For example, we create a synthetic review saying “After signing in on 2.4, the app freezes.” We label it relevant to the question “Users complaining that the app freezes after login.” When a real search is eventually run against this corpus, its returned review IDs can be checked against that label.

This step builds that checker. It does not run Atlas search, create embeddings, seed MongoDB, or use an LLM judge. It costs no inference or external service usage when run offline.

## What was added

| File | Purpose |
| --- | --- |
| `apps/api/src/evaluation/retrieval-dataset.ts` | 19 synthetic review records and 30 question/expected-result cases |
| `apps/api/src/evaluation/retrieval-score.ts` | Validation, metrics, recorded-result policy checks, and fingerprints |
| `apps/api/src/evaluation/retrieval-cli.ts` | Offline smoke, template, scoring, and comparison commands |
| `apps/api/src/libs/search/settings.ts` | Existing retrieval defaults shared with evaluation metadata |

The seed covers paraphrases, login complaints, exact error codes, app versions, ratings, a second owned app, a foreign tenant, irrelevant feedback, missing evidence, stale vectors, and deleted sources. The 30 cases contain 27 positive-evidence questions, two expected-empty cases, and one expected access denial.

Labels are explicitly **pending human review**. They are a starter benchmark, not established product truth. Several paraphrases share a review; this small synthetic set does not represent real-world diversity. Text containing malicious instructions is included as untrusted content, but this evaluator does not prove agent/prompt-injection resistance because no agent or model executes here.

## Three metrics, explained

The API returns at most six reviews, so these metrics use **K = 6**.

| Metric | Question it answers |
| --- | --- |
| Recall@6 | How many labeled relevant reviews did we find in the first six results? |
| Precision@6 | How many of those six available result positions contained relevant reviews? |
| MRR@6 | How close to the top was the first relevant review, averaged across questions? |

Suppose a question has two relevant reviews and search returns one of them in second place:

- Recall@6 is `1 / 2 = 50%`.
- Precision@6 is `1 / 6 ≈ 16.7%`.
- That question's reciprocal rank is `1 / 2 = 0.5`.

Precision@6 always divides by six, even when fewer results were returned. This makes comparisons consistent, but a question with only one relevant review cannot reach 100% Precision@6. It is diagnostic, not an acceptance threshold. Recall and MRR averages include every positive case, including missing/error cases with zero scores. Expected-empty and expected-denial cases have separate metrics instead of dividing recall by zero.

## Code worth learning

### 1. Label the expected evidence

From the seed dataset:

```ts
item('login-freeze', 'Users complaining that the app freezes after login', [1])
```

`[1]` is converted to the first synthetic review's ID. It is the expected answer key, not a result produced by search. Each case also declares its tenant, requested app IDs, and optional exact filters.

### 2. Score the recorded ranking

In `retrieval-score.ts`, after checking whether returned IDs refer to eligible, authorized corpus records:

```ts
const relevant = ids.map((id, i) => safe[i] && c.relevantReviewIds.includes(id));
const found = relevant.filter(Boolean).length;
const first = relevant.indexOf(true);
```

The scorer uses `found / expectedRelevantCount` for recall and `1 / (first + 1)` for reciprocal rank. No model decides whether the response “sounds good”; these are deterministic comparisons against labels.

Unknown, foreign-tenant, out-of-scope app, stale/deleted, or metadata-mismatched IDs count as evidence-policy violations and cannot count as relevant. A missing denial case does not pass merely because it has no hits: it must explicitly record `FORBIDDEN`. These checks validate recorded observations against this manifest; they do not replace backend authorization or prove real database behavior.

### 3. Identify the settings being compared

```ts
export const REVIEW_RETRIEVAL_SETTINGS = Object.freeze({
  mode: 'semantic', profileId: PROFILE_ID, index: REVIEW_VECTOR_INDEX,
  finalLimit: 6, evidenceLimit: 30, numCandidates: 100,
  revision: 'canonical-hash-v1',
});
```

The runtime retrieval function now reads its existing numeric defaults from this object. Its behavior is unchanged. Reports fingerprint both settings and the complete corpus/labels, so changes can be identified. Bump the revision when retrieval behavior changes. Hashes detect mismatches; they are not signatures or proof that a search actually used those settings.

## Run the free scoring smoke test

From the monorepo root:

```sh
npm run eval:retrieval
```

This creates perfect **oracle rankings** from the labels to exercise scoring plumbing. Its output is marked:

```json
{
  "mode": "harness-smoke",
  "provenance": "oracle-fixture",
  "diagnosticTargetsMet": null,
  "productionGateEligible": false
}
```

Perfect fixture scores do not mean semantic search works well. The command never searches, embeds, connects to MongoDB, or exports to LangSmith. `--live` is deliberately unsupported in this step.

## Prepare and score recorded results

```sh
npm run eval:retrieval -- --template --out /private/tmp/retrieval-template.json
```

The template lists every case with `reviewIds: []` and `errorCode: "NOT_RUN"`. It contains dataset/settings hashes but no review text, queries, credentials, or vectors. Output creation refuses to overwrite an existing file and uses private file permissions.

When results have actually been collected for the **matching synthetic corpus and IDs**, make a separate predictions file from that template. For a successful case, replace `NOT_RUN` with the ordered original review IDs and remove `errorCode`. Preserve the actual rank order. A successful empty result is an empty list with no error code. A real 403 app-access denial maps to `FORBIDDEN`; service/network failures map to `UNAVAILABLE`; invalid input maps to `INVALID_INPUT`.

Illustrative single row, not a measured result:

```json
{
  "caseId": "login-freeze",
  "reviewIds": ["000000000000000000000001"]
}
```

Then:

```sh
npm run eval:retrieval -- --predictions /private/tmp/retrieval-current.json --out /private/tmp/retrieval-report.json
```

Imported files are limited to 1 MiB, strict-schema checked, and tied to the bundled corpus/labels hash. Duplicate/unknown case IDs, duplicate review IDs, more than six hits, error-plus-hits rows, extra fields, and mismatched hashes are rejected. Missing cases remain in the denominator. Reports contain metrics and case IDs, not review/query text or raw provider errors.

This is a benchmark harness for its bundled manifest, not a generic scorer for arbitrary customer review IDs. No live collector or staging seed operation is implemented here. Preparing isolated test data/results is the next step. Changing corpus/labels requires versioning/review and invalidates older predictions. Imported provenance remains `unverified-import`; manually copied rankings cannot establish that Atlas executed correctly.

## Compare runs

```sh
npm run eval:retrieval -- --predictions /private/tmp/retrieval-current.json --baseline /private/tmp/retrieval-previous.json
```

Both inputs are prediction files, not scored reports. The CLI recomputes their metrics against the same dataset; it does not trust stored metric values. Settings may differ, but each settings hash must match its declared settings. Output shows the baseline fingerprint, whether settings changed, and deltas. Positive recall/MRR deltas are improvements; negative violation deltas mean fewer violations.

The diagnostic target is Recall@6 >= 0.85, all cases completed as expected, no evidence-policy violations, and all empty/denial cases correct. Regardless of scores, `productionGateEligible` remains false while labels/provenance/live execution remain unverified. This replaces the earlier planned Recall@10 target for this six-result endpoint; it does not pretend to measure ten retrieved reviews.

## Hybrid retrieval decision

**Keep the current semantic search plus exact metadata filters for now.** Do not introduce another index, package, database, or LLM call before measuring failures.

The seed's `AUTH_401` and version-specific cases make identifier failures visible. If actual recorded runs miss relevant error codes, add a bounded deterministic keyword branch using existing MongoDB capabilities where verified, then compare its rankings with the semantic baseline. Exact versions should continue to use metadata filters. Corpus size, query/index performance, normalization, authorization, and any reciprocal-rank fusion need their own tested change.

Candidate tuning should also be measured: 100 ANN candidates for 30 intermediate hits is the existing pilot default, not proven optimal. Do not label smoke results as evidence that these settings meet recall or latency targets.

## Verification and limits

- **30 new tests; all 247 API tests pass.** They cover hand-calculated metrics, missing/error cases, scope/filter/stale/deleted checks, malformed files, negative/denial handling, comparison, bounded reads, safe output, and no paid/live mode.
- API TypeScript checking passes.
- Actual root CLI smoke and template commands pass, with all template cases marked `NOT_RUN` and no production approval.
- No new dependency, database write, provider call, LangSmith export, deployment, flag enablement, or web change was needed. No live recall/latency result is claimed. Existing LangSmith embedding traces remain unchanged; this new scorer runs locally.

Rollback: stop using the evaluation command; no application data migration exists. The shared numeric settings preserve prior runtime values.

**Next 06F:** verify an explicitly configured staging Atlas deployment, review relevance labels, and prepare isolated corpus/results collection before measuring actual retrieval quality or changing search behavior. Production data/index mutation remains outside this step.
