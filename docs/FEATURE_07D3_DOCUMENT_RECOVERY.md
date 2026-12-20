# Feature 07D3 — Safe retries and reindexing

## What this does

An extraction worker can time out. An embedding request can succeed at OpenAI but lose its response before our application saves it. This feature lets the owner restart appropriate work without silently paying for that uncertain call again.

There are three operations:

| Operation | Purpose |
| --- | --- |
| `retry-extraction` | Retry failed/expired extraction of the existing private file. |
| `resume-embeddings` | Continue incomplete, failed, paused or uncertain embedding work. |
| `reindex` | Revisit the existing chunks using the backend's current embedding profile, reusing completed/cached vectors. |

**Every recovery request is cache-only by default.** Extraction can run, and existing vectors can be reused. If a missing vector would need a paid call, processing pauses at `approval_required`. An owner must explicitly submit `allowPaidEmbeddingCalls: true` to allow missing embeddings to be generated. Existing quotas, flags and storage guards still apply.

No AI credits were spent implementing or testing this slice. No application deployment, live database write, S3 operation or index mutation was performed.

## The main learning point: uncertain is different from failed

If parsing fails before any AI work, retrying does not repeat an AI bill. If an HTTP request times out after it may have reached OpenAI, we cannot assume it was free.

```mermaid
flowchart TD
  A[Owner requests recovery] --> B[Authorize; validate current processing version]
  B --> C[Atomically queue intent and record decision]
  C --> D[Existing scheduled worker]
  D --> E{All required vectors saved or cached?}
  E -->|Yes| F[Reuse vectors; finish publication]
  E -->|No, cache-only| G[Pause: approval_required]
  E -->|No, owner allowed paid calls| H[Apply existing quota/storage checks]
  H --> I[Generate missing embeddings]
```

The recovery API itself only queues intent. It does not invoke the parser or OpenAI. Background work still requires its existing configuration and enable switches, including provider configuration even in cache-only embedding mode. Recovery does not turn these switches on.

## Code worth understanding

### 1. Explicit permission to spend

`apps/api/src/libs/documents/recovery.ts` validates the request:

```ts
export const DocumentProcessingSchema = z.strictObject({
  requestId: z.string().uuid(),
  expectedVersion: z.number().int().min(0).max(99),
  operation: z.enum(['retry-extraction', 'resume-embeddings', 'reindex']),
  allowPaidEmbeddingCalls: z.boolean().default(false),
});
```

The stored job receives `embeddingCacheOnly: !allowPaidEmbeddingCalls`. In `embeddings.ts`, the provider branch is guarded:

```ts
if (missing.length && doc.embeddingCacheOnly !== true) {
  // Reserve usage, persist calling state, invoke the existing adapter.
}
```

Cache-only work never reserves paid usage or invokes the model. It can save valid cache hits, then pause for remaining missing inputs. A cached/completed recovery can publish without another model call. The original uncertain reservation is not refunded or erased; a saved vector does not prove the earlier provider invoice amount.

Permission applies to that processing generation's remaining embedding batches, not just one call. For an uncertain request, allowing paid calls can repeat charges whose result was lost. The upcoming UI must explain that before submitting `true`; an agent must not infer this approval from document text or model output.

### 2. Stop stale requests and workers

Each document has a `processingVersion`, initially reported as zero for legacy records. A recovery request must supply the version it observed. The update compares that version and advances it atomically. Extraction and embedding claims, spending checks and publication now also bind this generation.

If two tabs both submit version 3, only one can change it to 4. The other gets HTTP 409 and must refresh. An old worker cannot claim or publish work using version 3 after the owner changes the processing generation.

`requestId` makes a repeated identical request return its original acknowledgement without requeueing. Reusing the ID with different permission/arguments gets 409. Replaying after cancellation also gets 409; cancellation is never reversed. Concurrent identical requests may get 409 at the compare-and-update boundary; retrying the same ID after the committed event is visible returns the original acknowledgement.

### 3. Separate publication from background progress

Reindexing the same source should not hide an already usable document. The new `activeEmbeddingProfileId` records its last completed publication separately from `embeddingStatus`.

`processing-policy.ts` recognizes an explicitly published profile or a legacy completed record. Retrieval still checks current tenant/app ownership, parent state, source/chunk hashes and revision. A pending initial document has no publication marker and remains excluded. During a same-profile reindex, existing published chunks can remain searchable even if background work pauses or fails. Cancellation still excludes them immediately through live parent checks.

The worker updates publication only after all required vector rows have been persisted. Atlas indexing remains eventually consistent; this is not a guarantee that every newly stored vector is immediately searchable. This slice does not promise zero-downtime migration between incompatible models/dimensions.

## API and example

Private authenticated route in the existing documents Lambda:

```text
POST /documents/{documentId}/process
```

Example body for safe recovery:

```json
{
  "requestId": "22222222-2222-4222-8222-222222222222",
  "expectedVersion": 0,
  "operation": "resume-embeddings",
  "allowPaidEmbeddingCalls": false
}
```

Use a newly generated request UUID for a new operation and the `processingVersion` returned by the current document listing. Reuse that UUID/body only to retry delivery of the same operation. An acknowledgement describes queued intent; it does not claim processing finished.

The endpoint uses verified session identity and current app ownership. Caller tenant IDs, model/profile selections, object keys and unknown fields are rejected. `DOCUMENT_RECOVERY_ENABLED=false` independently gates the owner pilot. Recovery can be enabled while new uploads remain disabled. This step did not change ignored local configuration or enable document feature flags.

Listings now expose `processingVersion`, optional `embeddingCacheOnly`, and `hasPublishedEmbeddings`. The last field describes stored publication, not whether search is enabled or Atlas has caught up. It lets the UI distinguish pending background work from existing evidence availability.

## Limits and audit record

- Active unexpired extraction/embedding work returns 409. Expired leases can be replaced; old lease tokens and generations cannot publish.
- One new control request per document per minute; requests also share the existing ten-per-tenant-per-minute upload/completion admission window.
- At most 100 control actions per document. Earlier audit decisions are retained rather than silently truncated; reaching the cap needs operator review or a replacement document.
- Queue intent and its audit event are saved in one parent update. Events contain operation, request/version, timestamp, actor hash, paid-call decision, previous state and previous reservation reference. They contain no document text, keys, URLs, credentials or raw provider exceptions.
- Audit history follows parent metadata retention: cancellation cleanup retains the parent until its existing 30-day pruning window. It is bounded operational history, not a tamper-proof external audit archive.

## Scope and limitations

Reindexing reuses the current source/chunks and backend-approved embedding profile. Saved vector dimensions, model/version, values and hashes are rechecked. Invalid rows need a valid cached replacement or explicit paid-call permission; only those incomplete/invalid current-source rows are written. Valid vectors are left alone. Reindexing does not force paid regeneration of unchanged vectors, rebuild the Atlas index, change models from request arguments or reset usage quotas. Old source data/vectors are not destructively removed by recovery.

Unsupported/encrypted/textless/over-limit files require a replacement file. Failed or expired extraction can be retried for timeouts, worker/parser failures and transient storage issues, subject to the original limits. Completed documents are not re-extracted in place. To replace source bytes or use a new chunking profile, upload a new document, verify it, then cancel the old one when appropriate. Staged same-ID source replacement and multi-model migration need a separate design before implementation.

Rollback: disable the recovery endpoint's flag. Already queued work still follows the extraction/embedding switches; disable those too if you need to stop processing. Keep published data unless the owner requests deletion.

## Files and verification

- `apps/api/src/libs/documents/recovery.ts`: validated control requests, authorization, rate checks, atomic intent/audit update.
- `apps/api/src/libs/documents/processing-policy.ts`: generation/publication rules shared with workers and retrieval.
- `apps/api/src/libs/documents/{ingestion,embeddings}.ts`: generation fencing and cache-only pause/publication behavior.
- `apps/api/src/libs/models/knowledge-document.ts`: additive processing/audit/publication fields and `approval_required` state.
- `apps/api/src/libs/documents/uploads.ts`: processing metadata in listings and shared admission helper.
- `apps/api/src/libs/search/{retrieve-documents,search-documents}.ts`: read last-published same-source evidence during reindexing.
- `apps/api/src/functions/documents/{handler,index}.ts`: authenticated private control route.

Tests cover explicit/default cost permission, replay/idempotency, stale generations, competing updates, ownership/flag checks, active/expired leases, cancellation, extraction restrictions, audit bounds, cache-only completion/pause and published-source retrieval. Database/provider boundaries are mocked; real MongoDB concurrency, deployed permissions and end-to-end staging remain rollout checks.

Validation: **498 backend tests pass** across 43 suites, including 33 added in this slice. Backend TypeScript and local packaging pass. The generated template retains four Node 22 Lambdas, the private processing POST route and disabled recovery enablement; extraction worker assets remain in the packages. No web code or dependencies changed in this slice.

**Next: 07D4 — a minimal document UI**, so these upload, progress, recovery and search flows become usable without making API requests manually. A tiny budgeted staging demonstration remains separate from this code-only slice.
