# Feature 07D1 — Prepare document embeddings

Follow-up: [07D3](FEATURE_07D3_DOCUMENT_RECOVERY.md) now adds explicit cache-only recovery, paid-call permission and publication separate from processing status. The implementation record below describes the original 07D1 slice.

## The simple explanation

07C turned documents into small pieces of text. This step adds the backend code to turn those pieces into **vectors**: lists of numbers that represent their meaning. Later, a question will get a vector too, and MongoDB Atlas Vector Search will find nearby document vectors.

```mermaid
flowchart LR
  A[Private PDF or text file] --> B[07C: text chunks with source references]
  B --> C[Normalize and redact provider input]
  C --> D{Matching cached vector?}
  D -->|Yes| F[Save source-linked vector]
  D -->|No| E[Reserve quota; call embedding model]
  E --> F
  F --> G[07D2: vector retrieval, still to build]
```

This slice prepares embeddings; it does not yet search documents, build a vector index, answer questions or add an upload UI. All new provider tests are mocked. No AI credits were spent, live database data changed, application deployed or new hosting service created.

## The code that matters

### 1. Prepare the text and track the model version

`apps/api/src/libs/ingestion/identity.ts` adds:

```ts
export const DOCUMENT_EMBEDDING_PROFILE = {
  ...EMBEDDING_PROFILE,
  pipelineVersion: 'document-redacted-nfc-v1',
};

export function documentEmbeddingInput(text: string) {
  const input = embeddingInput(text);
  return {
    ...input,
    inputHash: hash(DOCUMENT_EMBEDDING_PROFILE, input.text),
  };
}
```

It reuses the existing review normalization/redaction rules: email addresses, OpenAI-style API keys and bearer tokens are replaced before sending text to the provider. This is limited pattern-based redaction, not complete personal-data or secret detection. Product descriptions and bug details stay in the text. Original chunks remain private in MongoDB for authorized citations; traces receive neither original nor redacted content.

The document profile currently uses the same existing OpenAI `text-embedding-3-small` model and 512 dimensions, with a separate document preprocessing version/hash. Review profiles remain unchanged. Changing a model, dimensions or preprocessing requires an explicit migration; this step does not silently re-embed existing data.

### 2. Reuse the existing embedding adapter

`apps/api/src/libs/documents/embeddings.ts` calls the existing `invokeEmbeddings` adapter after authorization, storage checks and usage admission:

```ts
reservation = await reserveUsage(context, config, {
  inputTokens: bound,
  outputTokens: 0,
});

const response = await attempt(missing.length, 0, () =>
  embed(missing.map(item => item.text))
);
```

The surrounding code persists a `calling` marker before the request and validates the result before using it. `embed` defaults to `invokeEmbeddings`; tests substitute a fake function. The existing native adapter is retained because it returns provider usage and response ordering as well as vectors, allowing the shared usage ledger to settle actual consumption. No additional AI framework or SDK is installed here. LangChain's text splitter remains the component introduced in 07C.

One scheduled invocation prepares **one batch**, at most 12 chunk rows and 25,000 conservative input tokens (UTF-8 bytes plus overhead). Duplicate normalized/redacted text inside that batch is sent only once. Valid cached vectors are reused only within the same tenant, app and document embedding profile. Cache reuse across separate concurrent documents is best effort, not a global exactly-once billing guarantee.

The current scheduler runs every two hours, so larger documents can take several runs. This favors a controlled pilot. A bounded manual staging runner or a faster configured schedule can be a later slice after the pipeline is verified; no new queue or scheduler is created now.

### 3. Save vectors separately from source text

The additive `knowledge_vectors` collection stores records shaped like:

```ts
{
  _id: deterministicChunkVectorId,
  tenantId, appId, documentId, chunkSetId, revision,
  sourceSha256, chunkOrdinal, chunkSha256,
  inputHash, profileId,
  model: 'text-embedding-3-small',
  dimensions: 512,
  pipelineVersion: 'document-redacted-nfc-v1',
  vector: [/* 512 finite numbers */],
  createdAt
}
```

The ID includes ownership, document, chunk set, ordinal and profile, so retries insert the same logical row instead of duplicating it. Existing rows are checked against their input/content hashes before being counted as complete. The vector is excluded from normal Mongoose reads; cache lookups explicitly select it. There is no raw document text in vector records or AI run summaries.

Keeping document vectors separate avoids changing the working review evidence schema/index, whose source IDs are MongoDB ObjectIds; documents have UUIDs and versioned chunk sets. A separate Atlas vector index will be prepared and verified in 07D2. Indexing/capacity approval is not implied by writing this model.

## States, retries and cancellation

The parent remains `state: chunked`. An independent `embeddingStatus` describes progress:

| Status | Meaning |
| --- | --- |
| Missing / `pending` | More chunks need vectors. |
| `leased` | A worker owns an expiring processing lease. |
| `calling` | The provider call may start or may already have started. |
| `embedded` | All current chunks have source-linked vector rows for this profile. Not yet searchable. |
| `deferred` | A pre-call condition failed; eligible again after a two-hour backoff. |
| `failed` | Invalid source/chunk data needs attention. |
| `uncertain` | A call may have been billed, or a post-call write failed. Automatic paid replay stops. |

Only current app owners on the pilot allowlist can process a document. Candidates are scoped using users/apps read from MongoDB. Claims and writes bind the tenant, app, parent state, source hash, revision, chunk-set pointer and unexpired lease. Ownership/flags are checked again before spending and saving vectors.

Cancellation removes extraction and embedding leases. An in-flight provider request may already be billed, but its result cannot publish through the revoked lease. Existing cancellation cleanup deletes vectors and chunks before releasing quota. Rotating bounded cleanup removes old orphan vectors after 24 hours; this is scheduled best effort, not a guaranteed deletion SLA. Future retrieval must reauthorize/hydrate the current parent and check cancellation immediately, even while Atlas still has stale index entries.

Before a call starts, a failed attempt can cancel its own token/cost reservation. After a call may have started, usage stays conservatively reserved/uncertain unless actual usage was settled. An expired `calling` lease becomes `uncertain` rather than triggering another paid request. Explicit recovery/reindex controls are a subsequent slice; there is no automatic recovery button yet.

## Cost controls and observability

- `AI_DOCUMENT_EMBEDDINGS_ENABLED=false` by default; the shared `AI_EMBEDDINGS_ENABLED` switch must also be true. Review-job enablement is independent.
- Requires the existing explicit global/tenant/user token limits, request cap, provider key and operator-assigned `AI_EMBEDDING_MAX_DB_BYTES` ceiling.
- Reuses the existing 80%-of-allocation storage guard and shared 5,000 evidence-slot cap. These are conservative pilot controls, not proof of Atlas tier capacity. Slots are not automatically refunded on deletion; repeated migrations may eventually require an operator-reviewed reconciliation.
- At most one provider attempt per batch. Completed chunks and valid cached inputs avoid repeat paid calls. No LLM is used to split text, decide what is missing or manage state.
- `document.embedding` traces and 30-day database run summaries contain chunk counts, model/profile, latency, usage, estimated cost and safe errors. Raw content, vectors, filenames and object URLs are excluded. Existing trace sampling/export settings still apply.
- The cost estimate reuses the application's existing embedding rate; it is not a new pricing verification or invoice guarantee. This slice adds no hosted service. Actual enabled runs consume existing AWS/MongoDB capacity and paid embedding usage.

## Main files

- `apps/api/src/libs/documents/embeddings.ts`: bounded batching, leases, cache, reservations, persistence and orphan cleanup.
- `apps/api/src/libs/ingestion/identity.ts`: document embedding profile and redacted input hashes.
- `apps/api/src/libs/models/knowledge-document.ts`: vector schema and embedding progress fields.
- `apps/api/src/libs/ai/{observability,run-history}.ts` and `models/ai-run.ts`: safe document-operation telemetry.
- `apps/api/src/libs/documents/{uploads,cleanup}.ts`: status listing, cancellation and deletion integration.
- `apps/api/src/functions/schedule/handler.ts`: existing scheduler invokes the bounded batch behind flags and time checks.

## Validation and next step

Tests cover batching, redaction, duplicate text/cache reuse, profile/source identity, malformed vectors, storage/quota denial, competing claims, deadlines, cancellation before/during provider work, uncertain calls, orphan cleanup and content-free telemetry. They mock MongoDB/provider boundaries and do not prove real concurrent MongoDB behavior, live embedding quality or deployed IAM permissions.

Validation: **415 backend tests pass** across 38 suites, including 25 added in this slice. Backend TypeScript and local packaging pass. All four packages use Node 22, retain the extraction worker assets and keep document embedding enablement off in the placeholder package configuration. No web code or dependency versions changed in this slice.

Before enabling: run a tiny explicitly budgeted staging check against the isolated test database and deployed role. Do not point test ingestion at production. No flags or deployment were changed in this slice. Rollback: disable document embeddings; retain sources/chunks, and use authorized cancellation if deletion is requested.

**Next small slice: 07D2 — document vector search**, including Atlas index preparation, current-source hydration and tenant/app enforcement. Then add controlled recovery/reindex operations and the minimal document UI/demo. RAG answers remain a separate feature.
