# Feature 07D2 — Search document chunks by meaning

Follow-up: [07D3](FEATURE_07D3_DOCUMENT_RECOVERY.md) adds a separate publication marker so completed same-source evidence stays searchable during reindexing. Legacy completed records remain supported. The record below describes the original 07D2 slice.

## What this adds

07C extracted document text. 07D1 prepared embeddings. This slice adds the backend search path: ask a question, generate its embedding, find nearby vectors in MongoDB Atlas, and return the original matching chunks with source references.

Example: **“Is the login issue fixed?”** can find a release-notes paragraph about sign-in failures even when the wording is different.

This returns evidence, not an AI-written answer. It does not count all matching complaints, run an agent or combine reviews and documents yet. It is implemented and tested locally; no document Atlas index was created and no application deployment or live semantic search was performed in this step.

## The flow

```mermaid
flowchart LR
  A[Authenticated question and app IDs] --> B[Authorize current owner and optional document IDs]
  B --> C{Completed documents available?}
  C -->|No| D[Return empty; no embedding call]
  C -->|Yes| E[Check Atlas index definition and readiness]
  E --> F[Shared query cache, quotas and embedding adapter]
  F --> G[Atlas vector search with tenant/app/profile/document filters]
  G --> H[Re-read live vector metadata and source chunks]
  H --> I[Check hashes, revision and source references]
  I --> J[Recheck active documents and app access]
  J --> K[Return up to four citeable chunks]
```

## Code worth understanding

### A question becomes a vector

`apps/api/src/libs/search/search-documents.ts` performs authorization and readiness checks before invoking the shared query helper:

```ts
const tenantId = String(await authorizeDocumentSearch(
  actorUid, scope.appIds, scope.documentIds
));

// The service also checks for completed documents before this point.
await assertDocumentIndexReady();
const result = await embedSearchQuery(
  { tenantId, actorUid, appIds: scope.appIds, deadlineAt },
  prepared,
  'documents'
);
```

`actorUid` comes from the authenticated backend session. The request cannot provide a tenant, model, vector, index name or score threshold.

`query-embedding.ts` contains the existing review search logic moved into a shared helper. Both searches retain normalization/redaction, shared per-tenant ten-searches-per-minute admission, monthly usage limits, actual usage settlement and no automatic paid retry. They share a 100-entry, five-minute warm-process cache, with separate namespaces and tenant/actor isolation. Only query vectors are cached; document text/results are always read again.

Query embedding still uses the existing model and preprocessing shared with review search. The document profile has a different identity/version hash but currently the same model, 512 dimensions and text transformation. Query tracing uses the existing `search.embedding` operation. A future model migration must keep query and indexed document embedding spaces compatible.

### Atlas finds candidate chunks

`apps/api/src/libs/search/retrieve-documents.ts` uses a bounded native MongoDB pipeline:

```ts
{
  $vectorSearch: {
    index: 'document_chunks_vector_v1',
    path: 'vector',
    queryVector: request.queryVector,
    numCandidates: 100,
    limit: 30,
    filter: {
      tenantId,
      appId: { $in: authorizedApps },
      profileId: DOCUMENT_PROFILE_ID,
      documentId: { $in: completedDocumentIds }
    }
  }
}
```

The application chooses `completedDocumentIds` from live, tenant/app-owned parents with the current embedding profile and completed embedding status. Optional requested document IDs further restrict that set. This prevents partial documents from crowding useful completed documents out of the candidate pool.

Filters run **inside** vector search. Their fields must be declared as `filter` fields in the vector index. MongoDB documents the [vector/filter index definitions](https://www.mongodb.com/docs/vector-search/indexes/vector-search-type/) and [vector-search stage and supported prefilter value types](https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/).

This reuses the review service's native retrieval approach. It gives explicit control over authorization, projections, query time limits and live-source checks without adding another integration package. LangChain's text splitter and existing model integrations remain in place; a new framework abstraction is not needed for this database query.

### A candidate is not permission to return text

Atlas indexes update asynchronously. An indexed vector can temporarily refer to a document that was cancelled, replaced or deleted.

The retriever therefore re-reads live vector metadata, document parents and chunk sets. It checks tenant/app ownership, the active chunk-set pointer, revision, extraction/embedding profiles, source SHA256, chunk SHA256, redacted embedding input hash, deterministic vector identity and ordinal. It then rechecks live parent state and app access before returning results. Cancelled, partial, missing or mismatched sources are excluded.

Results contain original text and structured citations:

```ts
{
  documentId, appId,
  filename: 'Release notes.pdf',
  text: 'Known issue: login fails offline.',
  score: 0.91,
  source: {
    documentId, revision: 1, chunkSetId, chunkOrdinal: 0,
    page: 2 // or a Markdown heading
  }
}
```

There is no public S3 URL, presigned download grant, credential or vector in the response. Source text, filenames and headings remain untrusted strings. The future UI must render them as escaped text; a future RAG assistant must treat them as evidence rather than executable instructions. This slice does not create a document viewer or fabricate clickable citation links.

## Limits and relevance

- At most four result chunks, drawn from thirty scored hits and one hundred ANN candidates.
- A question is at most 1,000 JavaScript characters and 2,048 conservative input tokens (UTF-8 bytes plus overhead).
- At most fifty authorized app IDs and twenty optional document UUIDs; duplicates and unknown input fields are rejected.
- Query-time limits, Lambda deadlines and the existing shared search budget apply. Search does not require upload, extraction or document-embedding flags to remain enabled.
- `AI_DOCUMENT_SEARCH_ENABLED=false` is an independent default-off owner pilot flag.
- `AI_DOCUMENT_SEARCH_MIN_SCORE=0.7` is a server-owned **uncalibrated starter threshold**, not a measured document quality gate or confidence probability. Review calibration results do not validate documents. It needs a separate representative document retrieval evaluation before rollout.
- `complete: false` explicitly means a ranked evidence sample, not an exhaustive search or exact statistic. Empty results do not prove that an issue never happened.

When there are no current completed documents, the service returns an empty result without an AI call. When data exists but the index is absent, mismatched, unqueryable or cannot be inspected, the service fails closed before generating a paid query embedding. A missing vector index never silently becomes keyword search. A later retrieval failure does not refund an embedding that already completed.

## Prepared index and safe setup command

The proposed index is named `document_chunks_vector_v1` on `knowledge_vectors`. It indexes the 512-dimensional `vector` field using cosine similarity, plus `tenantId`, `appId`, `profileId` and `documentId` as filters. Importing the definition never creates or changes an index.

Print the definition offline:

```sh
npm run documents:search-setup -- --definition
```

The optional `--check` mode is read-only. Like review diagnostics, it requires explicit `AI_SEARCH_DIAGNOSTIC_ENABLED=true` and `AI_SEARCH_DIAGNOSTIC_DB_URI` including a database name. It does not load the application's `.env`, default to `DB_URI`, create an index or generate embeddings. Keep credentials in local configuration, never paste them into chat or committed files. Use the isolated test database for staging.

Creating the index and enabling the feature remain separate authorized rollout actions. Confirm current Atlas tier support, available cluster-wide index slots, storage allocation, permissions and performance first. This step does not assume free capacity or purchase an upgrade. Collection-level index counts do not prove remaining cluster-wide capacity. No additional cloud service or dependency was introduced.

## API and main files

`POST /search-documents` reuses the existing authenticated search Lambda and private API Gateway configuration. The gateway resource selects the service; the JSON body cannot override it. Firebase authentication precedes parsing/database work. Errors use safe messages and responses are `Cache-Control: no-store`. The existing `/search-reviews` contract remains unchanged. No browser proxy/UI was added yet.

```json
{
  "appIds": ["an authorized MongoDB app ID"],
  "query": "Is the login issue fixed?"
}
```

Main files:

- `apps/api/src/libs/search/{search-documents,retrieve-documents}.ts`: question API service and live-source retrieval.
- `apps/api/src/libs/search/query-embedding.ts`: shared query caching, rate limits, usage and model call.
- `apps/api/src/libs/search/document-vector-index.ts`: definition, compatibility checks and preflight.
- `apps/api/src/evaluation/document-vector-setup-cli.ts`: offline definition and explicitly configured read-only inspection.
- `apps/api/src/functions/searchReviews/{handler,index}.ts`: two routes in the existing Lambda.

## Verification and remaining work

Tests mock external boundaries and exercise the real query preparation, embedding adapter, usage and retrieval logic where appropriate. Cases include cross-tenant/app access, input injection, partial/cancelled documents, deletion during hydration, changed sources/hashes/profiles, invalid scores, source instructions, index readiness, offline diagnostics, shared cross-service rate limits and query cache isolation.

Validation: **465 backend tests pass** across 42 suites, including 50 added in this slice. Backend TypeScript, the offline definition CLI and local packaging pass. The generated template retains four Node 22 Lambdas and includes the private POST document-search route with document search disabled. Worker assets from 07C remain packaged.

No live Atlas retrieval, real relevance calibration, live database writes, AI calls or application deployment were performed in this slice. Packaging verifies route/runtime configuration locally; it does not prove deployed IAM, Gateway or MongoDB behavior. Existing web code is unchanged.

Next: **07D3 controlled recovery and reindexing**, followed by the minimal document UI/demo. Before enabling the pilot, perform a tiny explicitly budgeted isolated staging run that proves actual document embeddings, Atlas retrieval, source citations and cancellation. Rollback: disable document search independently; review search and stored documents remain available through their existing controls.
