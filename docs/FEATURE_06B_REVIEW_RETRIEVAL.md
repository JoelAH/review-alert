# Feature 06B — Retrieve similar reviews safely

## What this step does

Feature 05 prepared review embeddings. Feature 06A prepared the index definition. This step adds the backend function that asks Atlas for reviews with similar embeddings.

Think of it as: **query vector → search the owner's apps → check current reviews → return up to six results**.

Implementation: `apps/api/src/libs/search/retrieve-reviews.ts`. This is a reusable backend function, ready for later API/tool integration. It does not yet turn a typed question into a vector or expose a search endpoint.

## 1. Validate the request and determine access

```ts
const owner = await UserModel.findOne({ uid: actorUid })
  .select({ _id: 1, 'apps._id': 1 }).lean();
if (!authorizedApps(owner, request.appIds)) {
  throw new RequestError('App access denied', 403);
}
```

`actorUid` must come from verified backend authentication. The request cannot supply a tenant ID. All requested apps must belong to that account; a request mixing an owned app and a foreign app is rejected.

Zod also checks the vector has 512 finite values, is nonzero, and declares the current embedding profile. It validates bounded filters for rating, category, date, and app version. A profile declaration cannot prove which model generated a vector: the next step must generate query embeddings on the backend using the matching profile.

## 2. Search within that scope

The following excerpt shows the fixed search bounds and required filters; the implementation also adds validated optional metadata filters.

```ts
{ $vectorSearch: {
  index: REVIEW_VECTOR_INDEX,
  path: 'vector',
  queryVector: request.queryVector,
  numCandidates: 100,
  limit: 30,
  filter: {
    tenantId,
    appId: { $in: apps },
    sourceType: 'review',
    profileId: PROFILE_ID,
    status: 'ready',
  },
} }
```

Tenant/app restrictions apply inside the search. The next projection returns only evidence IDs and similarity scores, excluding stored vectors. The search has a three-second server execution limit. See the [official MongoDB vector-search documentation](https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/).

The initial settings retrieve up to 30 hits for validation and return at most six distinct reviews. They are pilot settings, not a measured quality guarantee. MongoDB recommends starting around 20 candidates per returned search hit; the current 100 candidates for 30 intermediate hits needs recall/latency evaluation and possible tuning before rollout.

## 3. Check each original review

Atlas search indexes can lag behind database changes. The function therefore rereads live evidence and canonical reviews with ownership filters, checks the embedding model/version, and verifies the original content still matches the embedding:

```ts
if (row.sourceContentHash !== reviewHash(review.comment) ||
    row.inputHash !== embeddingInput(review.comment).inputHash) continue;
```

Deleted records, edited content, mismatched apps, and reviews that no longer satisfy metadata filters are excluded. App ownership is checked again before returning results. Remaining hits are deduplicated by original review ID.

Each result includes original text, internal review/app IDs, rating, date, available category/version, similarity score, and source references. Only HTTPS links on recognized store hosts are returned; unavailable links are omitted. Reviewer names and vector arrays are not selected. Original review text can still contain personal information and prompt injection: later model callers must apply redaction and treat it as untrusted evidence.

## Controls and limitations

- `AI_SEMANTIC_SEARCH_ENABLED` defaults to `false`; the existing `AI_OWNER_UIDS` pilot allowlist also applies. No handler is wired to this service yet.
- Missing ownership fails closed. Unexpected database failures return a generic unavailable error without leaking driver details or running an unscoped fallback search.
- Search results are a limited similarity sample, not exact counts or complete coverage. Index lag and stale-hit rejection can produce fewer results, including zero. Empty results do not establish index health.
- No new packages, infrastructure, inference calls, index creation, or deployment were needed. No LangChain adapter is added in this step; later RAG/tools can call this function.

## Verification and next step

Twenty-four new tests cover validation, tenant/app isolation, deleted/stale sources, metadata checks, ownership revocation, deduplication, bounded results, safe links, and sanitized failures. All **181 API tests** and backend TypeScript checking pass.

These tests mock database boundaries. Real Atlas execution, permissions, index readiness, and retrieval quality remain unverified. Use 06A diagnostics and explicitly authorized staging checks before rollout.

**Next: 06C — generate the question's embedding within usage limits and expose an authenticated backend search API.** UI and combined retrieval remain subsequent steps.
