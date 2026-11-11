# Feature 06C — Turn a question into a review search

## What changed

You can now send a question to a backend API that embeds it and calls the retrieval function from 06B. The code is implemented and tested locally; the endpoint has not been deployed or tested against a real Atlas index.

The flow is:

```text
Verified session → validate question/apps → check app ownership
    → admit request and reserve budget → embed question (or reuse cached vector)
    → settle usage → scoped Atlas retrieval → current original reviews
```

This is semantic search. It returns evidence; it does not yet generate an answer or perform agent actions. The heavy work stays in Lambda.

## API contract

`POST /search-reviews` requires both the existing API Gateway key (`x-api-key`) and a Firebase session cookie passed as `Authorization: Bearer <session-cookie>`. A gateway key alone does not authorize a user. The next web step will call this from server-side code so the gateway key stays private.

Example JSON body:

```json
{
  "query": "Users complaining that the app freezes after login",
  "appIds": ["507f1f77bcf86cd799439012"],
  "filters": { "appVersion": "2.4", "rating": 1 }
}
```

`appIds` are internal embedded app IDs from the user's MongoDB account, not store package IDs. Filters are optional: rating, category, dateFrom/dateTo (ISO timestamps with timezone), and exact app version. Unknown keys, tenant/user overrides, supplied vectors, and model selections are rejected. Questions are limited to 1,000 characters and a conservative 2,048-token admission bound measured as UTF-8 bytes plus overhead. Raw JSON payloads are limited to 8 KiB.

Successful responses contain `reviews` (at most six, with original identifiers/source references), `mode: "semantic"`, `complete: false`, and `embeddingCacheHit`. `complete: false` means the response is a limited similarity sample, not a complete inventory or exact count. Responses set `Cache-Control: no-store`.

Invalid inputs return 400, invalid sessions 401, unauthorized apps 403, oversized payloads 413, quota/rate limits 429, and unavailable configuration/provider/database operations 503. Raw parser, model, and database errors are not returned or logged.

## Three useful code excerpts

### 1. Identify the caller before doing work

In `apps/api/src/functions/searchReviews/handler.ts`:

```ts
const uid = await authenticateSession(event.headers);
// Parse and validate the request, then connect to MongoDB.
response = formatJSONResponse(await searchReviews(uid, parsed.data, deadlineAt));
```

Identity comes from the verified session. `authorizeReviewSearch()` checks that every requested app belongs to this account before budget admission or a provider call. The retrieval service repeats authorization and its existing current-source checks, including when the vector came from cache.

### 2. Reuse the existing embedding profile

In `apps/api/src/libs/search/search-reviews.ts`:

```ts
const prepared = embeddingInput(query);
const response = await attempt(1, 0, () => invokeEmbeddings([prepared.text]));
await settleUsage(reservation, response.usage);
```

`embeddingInput()` uses the same normalization and redaction as review embeddings. The native adapter requests `text-embedding-3-small` with 512 dimensions; it also preserves actual token usage for settlement. Query and review vectors must use the same profile to be comparable. The existing adapter's API fields were checked against the [official OpenAI embedding reference](https://developers.openai.com/api/reference/resources/embeddings/methods/create).

This reuses the existing native adapter rather than adding another provider wrapper. LangChain classification remains as before; no new LangChain abstraction is needed for this step.

### 3. Pass the vector to scoped retrieval

```ts
const reviews = await retrieveReviews(actorUid, {
  ...scope,
  profileId: PROFILE_ID,
  queryVector: vector,
});
```

06B handles the actual `$vectorSearch`, tenant/app filters, live evidence/source reads, stale-content rejection, and source references. Original review text remains untrusted and may contain personal information; future RAG code must apply its own provider-bound redaction and treat text as evidence, not instructions.

## Cost and failure controls

- Reuses global, tenant, and user monthly token/request limits in `ai_usage`, plus the existing optional global dollar cap. Query embeddings share these budgets with classification and review ingestion.
- Reserves a conservative input bound before inference, then settles actual usage. If a provider call fails ambiguously, reserved usage remains accounted as uncertain. A failure before the call starts cancels reserved tokens; request attempts still count. Successful embeddings remain charged if subsequent retrieval fails.
- Uses atomic conditional admission in the existing MongoDB collection to allow ten searches per tenant per fixed UTC minute, including cache hits. This is a fixed-window limit: calls can straddle a minute boundary. It is shared across Lambda instances, not a global concurrency guarantee. Expired minute rows are removed by the existing scheduled cleanup; no TTL index is assumed.
- Reuses a query vector for five minutes within a warm Lambda, with at most 100 entries. Cache keys include tenant, authenticated actor, profile, and redacted input hash. Raw questions and review results are not cached. App access and current reviews are always checked again.
- Cache hits use zero model tokens but still consume rate and monthly request limits. Cold starts, different Lambda instances, eviction, or concurrent misses can cause another paid embedding call; the cache is a best-effort saving, not distributed deduplication.
- Uses the existing 15-second provider timeout, a 28-second Lambda configuration, and deadline checks before inference/retrieval. No automatic paid retry. Database/network waits can still exhaust a request; uncertain reservations fail conservatively rather than granting extra budget.

No new packages or paid hosting services were introduced. Model usage is still billable: the current standard embedding input rate is $0.02 per million tokens. For example, 1,000 queries at 50 tokens each cost about $0.001 in embedding inference; at this endpoint's conservative 2,048-token bound, approximately $0.041 before cache savings. These exclude hosting/database/log charges and review backfills. See [official model pricing](https://developers.openai.com/api/docs/models/text-embedding-3-small). No free inference allowance is assumed.

## Observability

Paid query embedding attempts reuse the metadata-only observer. The operation is `search.embedding`, with latency, attempt count, actual/unknown token usage, estimated cost, and safe error codes in existing logs and tenant-owned `ai_runs` history. The existing sampled LangSmith export remains opt-in. Queries, vectors, review text, credentials, and raw errors are excluded from this telemetry.

The history schema accepts the new operation alongside old ones. `reviewCount` is zero for a query embedding; exported/logged metadata uses `query_count: 1`. Cache hits make no provider attempt and therefore create no embedding trace; their request admissions remain in usage counters. This step traces embedding calls, not a complete retrieval/workflow tree or evaluation benchmark.

## Rollout and verification

`AI_SEMANTIC_SEARCH_ENABLED=false` remains the default, including in the packaged Lambda. Enabling it for `AI_OWNER_UIDS` permits paid question embeddings with configured provider credentials and shared usage ceilings. Query embedding is independent of review-ingestion flags: `AI_EMBEDDINGS_ENABLED` still controls background review embeddings. Search writes no evidence vectors and does not need the background storage-capacity setting.

Before enabling search, explicitly verify Atlas/index readiness and compatible ready evidence using 06A's diagnostics and authorized staging checks. A missing/unready index can cause a search to fail or return no hits after the question embedding has already incurred cost. An empty result is not proof that users have no complaints.

Verified locally:

- All **217 API tests** pass, including 36 new tests for this step. The service tests exercise actual validation, redaction, quota logic, embedding adapter, observer, and retrieval together with fake network/database boundaries. They do not prove real MongoDB concurrency or real vector recall.
- Backend TypeScript checking passes.
- Serverless packaging with placeholder environment values passes for all three Node.js 22 Lambdas. The packaged search function has a 28-second timeout, a private gateway route, disabled rollout, and no environment files in archives.

No deployment, live database connection, index creation, or paid AI call occurred. The web app was unchanged. Roll back by disabling the search flag; existing review collection/classification contracts are unchanged. The added run-operation value and minute counters are backward-compatible data additions.

**Next: 06D — a small semantic-search UI through an authenticated server-side web proxy.** Hybrid retrieval and retrieval-quality evaluation should follow as separately reviewable tasks.
