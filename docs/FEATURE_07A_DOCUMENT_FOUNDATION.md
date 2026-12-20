# Feature 07A — Document-upload foundation

## What this step does

Before accepting release notes or PDFs, the backend needs to answer:

1. Does this app belong to the caller?
2. Is the declared file supported and within limits?
3. Does this account have room for it?
4. If the attempt is cancelled, can we safely release its allowance?

This step adds those building blocks. It does **not** upload files yet. There is no new endpoint, UI, storage resource, PDF parser, embedding call, or retrieval-ready document.

## Existing storage audit

- `apps/api/serverless.ts` configures an S3 **deployment bucket** for application packages. It is not treated as product-document storage.
- `apps/web/src/lib/firebase/config.ts` initializes Firebase Storage, but no product upload implementation or tracked security rules/lifecycle configuration was found. Initialization alone does not establish a safe reusable bucket or its billing.
- No live AWS/Firebase resource inspection or cloud mutation happened. Private storage selection/verification is a 07B task. Existing resources will be preferred where suitable; no free storage allowance is assumed.

## New modules

| Module | Responsibility |
| --- | --- |
| `apps/api/src/libs/documents/policy.ts` | Metadata validation and bounded preliminary byte checks |
| `apps/api/src/libs/documents/drafts.ts` | App ownership, quota reservation, pending draft creation/cancellation |
| `apps/api/src/libs/models/knowledge-document.ts` | `knowledge_documents` and `document_quotas` schemas |

These are internal backend modules for later Lambda endpoints. The frontend and current review services are unchanged.

## File policy

Declared uploads accept:

- `.pdf` with `application/pdf`.
- `.txt` with `text/plain`.
- `.md` with `text/markdown` or `text/plain`.

The filename is bounded, cannot contain path separators/control characters, and must have a supported extension. Size must be a positive integer, at most **5 MiB**. Unknown fields are rejected, including caller-provided tenant IDs, object keys, or ready states.

`inspectDocumentUpload()` checks the received bytes match the declared size. For text/Markdown it checks valid UTF-8, nonempty text, and rejects binary control bytes. For PDF it checks a supported leading version signature and EOF marker.

**PDF envelope checks do not establish that a PDF is valid or safe.** A header/trailer can be forged. Parsing, encryption/page limits, extraction bounds, hostile-file handling, and image-only rejection remain for a bounded ingestion worker. Passing the check returns `envelope-checked`, never `ready`. Markdown/HTML/instructions remain untrusted content; the function does not render or execute them.

## Three useful code excerpts

### 1. Validate metadata at the backend boundary

```ts
const parsed = DocumentDraftSchema.safeParse(input);
if (!parsed.success) {
  throw new RequestError('Invalid document metadata', 400);
}
```

The strict Zod schema rejects ownership/state overrides. `actorUid` is a separate argument that must come from verified backend authentication. The service resolves that Firebase UID to the MongoDB user ID used as tenant scope, then checks the requested internal app ID.

### 2. Reserve room atomically

The conditional admission includes:

```ts
count: { $lt: DOCUMENT_LIMITS.tenantDocuments },
bytes: { $lte: DOCUMENT_LIMITS.tenantBytes - request.sizeBytes },
```

The same update increments count/bytes and records this draft's reservation. Limits are **20 reserved documents and 50 MiB per tenant**, including pending drafts. Admission is not a count-then-insert race across independent queries: the decision and counter update operate on one tenant-owned quota record using its ordinary `_id` index.

The subsequent document insert is a separate operation. If it fails ambiguously, quota remains conservatively reserved because the insert may have committed. This avoids over-admission, but can strand quota. Reconciliation must be implemented before public upload access.

### 3. Check bytes without storing binaries in MongoDB

```ts
return {
  sha256: createHash('sha256').update(bytes).digest('hex'),
  byteLength: bytes.length,
  format,
  status: 'envelope-checked',
};
```

This shortened excerpt shows the returned fields. The schema stores metadata only; unknown binary fields are rejected. Actual binaries will use verified private object storage in 07B. Hashing is deterministic and has no AI cost.

## Draft lifecycle and cancellation

`createDocumentDraft()` returns an opaque document ID, app ID, `pending_upload` state, and a five-minute upload-expiry timestamp. It returns **no object key, URL, or storage permission**. The timestamp is a future upload-window boundary; it is not an active signed URL or automatic cleanup job.

Cancellation requires the same tenant and continued app ownership. It conditionally changes a pending draft to `cancelled`; a competing state change fails instead of freeing an active document's allowance. Quota release is conditional on the specific reservation still existing with the expected byte count. Repeated cancellation cannot decrement twice. A retry can finish a failed quota release after a document already became cancelled.

At this point the schema only permits pending/cancelled states. Processing/ready revisions will be added with their ingestion semantics, rather than accepting a client flag that makes an unchecked file searchable.

## Rollout and limits

`DOCUMENT_UPLOADS_ENABLED=false` is the default. The internal service also uses the existing `AI_OWNER_UIDS` pilot allowlist, independently of search/classification/model flags. It does not require provider credentials. The document flag is not injected into Lambda yet because no handler is wired.

Before exposing a real upload endpoint, 07B must add verified private storage, bounded signed uploads/completion checks, authentication/rate limits, expired/orphan reservation reconciliation, scoped cancellation/storage cleanup, and actual MongoDB concurrency/integration checks. A stalled draft currently holds allowance until cancellation/reconciliation; expiry alone does not free it. No automatic index/TTL creation is claimed.

No existing cloud bucket, database record, or production setting was changed by implementing this slice. Keep the feature disabled to roll back; existing reviews/search remain available.

## Verification and cost

**37 new tests; all 316 API tests and backend TypeScript checks pass.** Tests cover filename/MIME/size and byte checks, tenant/app isolation, metadata-only schema behavior, conditional quota admission, ambiguous-write accounting, cancellation retries, and state races. They emulate atomic database updates at the boundary; they do not prove real MongoDB concurrency or real object-storage behavior.

No new dependencies, model calls, live database writes, cloud-storage requests, or infrastructure were needed. This step used **no AI credits**.

**Next: 07B — connect the foundation to verified private object storage and authenticated upload/completion APIs, with quota reconciliation before public enablement.** Extraction/chunking and document embeddings remain later steps.
