# Feature 07C — Turn documents into citeable text chunks

## What this step does

A PDF is a file, but a language model needs text. This step reads text from PDF, plain text and Markdown, then splits it into smaller pieces called **chunks**. Each piece keeps its source page or Markdown heading, so a later answer can cite the evidence.

Example: a release-notes PDF becomes `page 1 → "Login fixed in version 2.4"` and `page 3 → "Known issue: sign-in fails offline"`. Empty pages are recorded rather than silently treated as extracted text. Markdown retains ATX headings (`#`, `##`, etc.); heading-like lines inside fenced code blocks stay ordinary content. Setext headings are ordinary text in this MVP.

**No AI model is involved.** There is no OpenAI request, embedding, vector search or generated answer in 07C. The parser and splitter run in the backend. Local tests cost no AI credits. Once deployed/enabled, parsing uses the existing Lambda's compute and MongoDB/S3 capacity.

## Where LangChain fits

`apps/api/src/libs/documents/extract-worker.ts` uses the pinned `@langchain/textsplitters@1.0.2` package:

```ts
const splitter = new UnicodeTextSplitter({
  chunkSize: 2000,
  chunkOverlap: 300,
  lengthFunction: s => Buffer.byteLength(s),
  separators: ['\n\n', '\n', ' ', ''],
});
const pieces = await splitter.splitText(section.text);
```

`UnicodeTextSplitter` extends LangChain's `RecursiveCharacterTextSplitter`. It tries paragraphs first, then lines, spaces and individual characters. The small override preserves Unicode code points in the last fallback, so emoji aren't split into broken surrogate halves.

The numbers are **UTF-8 bytes**, not exact model tokens: roughly 500 tokens per chunk and 75 tokens of shared context for typical English. Other languages have different ratios. The overlap repeats some context at a boundary so a sentence or explanation is easier to understand later. Model-specific token budgets will still be required before embedding or answering in subsequent features.

## Processing flow

```mermaid
flowchart LR
  A[Private verified S3 source] --> B[Existing scheduled Lambda]
  B --> C[Authorize owner and app; claim expiring lease]
  C --> D[Bounded extraction worker]
  D --> E[PDF text or UTF-8 text]
  E --> F[LangChain splitter; source metadata and hashes]
  F --> G[Atomic knowledge_chunk_sets record]
  G --> H[Publish parent state: chunked]
```

The original `uploaded_unverified` state means the upload's bytes and private copy passed preliminary checks. It does **not** mean the PDF was parsed or is searchable. The new states are:

| State | Meaning |
| --- | --- |
| `extracting` | One worker holds a 60-second processing lease. |
| `chunked` | Extraction succeeded and the complete chunk set was published. Still not indexed/searchable. |
| `extraction_failed` | Invalid/unsupported extraction or exhausted attempts. Source stays private and can be cancelled. |

`DOCUMENT_EXTRACTION_ENABLED=false` is independent of upload and cleanup flags. It defaults off in configuration and tests; this step did not enable it in the ignored local `.env` or deploy application changes. The owner allowlist and current app ownership constrain candidate selection and are checked again around extraction. The existing two-hour scheduler processes at most two documents, only when it has sufficient remaining execution time. This is a deliberately small scheduled batch, not immediate upload processing.

## Worker limits and PDF behavior

`unpdf@1.9.1` supplies a serverless PDF.js bundle compatible with Node 22. The current 2.x line requires Node 24, so this project pins 1.9.1. No native canvas package or new hosted parser is introduced. [Versioned package](https://github.com/unjs/unpdf/blob/v1.9.1/package.json), [versioned usage documentation](https://github.com/unjs/unpdf/blob/v1.9.1/README.md).

| Limit | Behavior |
| --- | --- |
| Input | 5 MiB maximum, retaining the upload limit. |
| PDF | At most 100 pages, checked before extracting pages. |
| Extracted text | At most 100,000 normalized UTF-8 bytes; a conservative bound stricter than the planned 100,000-token ceiling. PDF item accounting is stricter still. |
| Chunks | At most 300; each at most 2,000 UTF-8 bytes. |
| Time | Worker terminated after 20 seconds, including startup and splitting. |
| Heap | 192-MiB old-generation, 16-MiB young-generation and 4-MiB stack limits. |

Pages are extracted sequentially. Encrypted PDFs, malformed files, invalid UTF-8 and documents without extractable text fail with safe codes. This feature does not perform OCR: scanned/image-only PDFs need a text-based replacement. A mixed document can have blank or image-only pages; `emptyPages` records them. Fonts/CMaps that need external resources can result in missing text; there is no claim of perfect extraction for every PDF. These cases need a representative staging corpus before rollout.

Extraction runs in a native worker thread that receives file bytes and format, with an empty environment. Outbound fetch/HTTP/TCP/TLS functions are disabled in that worker, PDF evaluation/XFA and external resource fetching are disabled, and no document instructions are executed. Parser stdout/stderr are discarded; application logs contain fixed event/error codes, never document text or raw exceptions. The worker is **not an OS security sandbox**: heap limits exclude some native/ArrayBuffer memory. Lambda memory and timeout remain outer boundaries. Keep the parser pinned, reviewed and updated; this is not antivirus scanning.

## Persistence, retries and cancellation

`knowledge_documents` remains the tenant/app-owned parent. `knowledge_chunk_sets` stores one bounded atomic extraction result, with:

```ts
{
  _id: leaseToken,
  tenantId, appId, documentId, revision, sourceSha256,
  profile: 'text-v1-unpdf1.9.1-utf8-2000-300',
  chunks: [{ ordinal: 0, text, sha256, page: 1 /* or heading */ }],
  pageCount, emptyPages, textBytes, createdAt
}
```

A separate set avoids partially saving hundreds of chunk rows. Each attempt gets a unique immutable set. Only the parent pointer publishes it, and publication requires the same active lease, tenant, state and unexpired deadline. Cancellation clears the lease and changes state; stale work cannot restore `chunked`.

Content hashes and the versioned extraction profile are inputs for future embedding reuse and model migrations. This step does not yet add a retrieval endpoint or vector index. Future readers must authorize the current parent/app, require its published pointer and verify source revision/profile; collection access alone is never authorization.

Temporary storage/database failures return to the pending extraction state for the next scheduled attempt. Parser failures stop immediately. Abandoned leases can be reclaimed; three claims maximum prevent endless retries. Explicit retry/reindex controls are part of 07D. Cancellation cleanup deletes source objects and derived sets before releasing quota. Old unpublished results are pruned after 24 hours in rotating bounded batches. Active sets are retained. Cleanup's active-state check must be extended when 07D introduces additional indexed/ready states.

The database changes are additive. No production index or collection is created by this implementation run; models retain disabled automatic collection/index creation. Rollout must verify collection permissions/creation behavior in the isolated staging database before enabling scheduled processing. M0 storage headroom and future embedding vectors remain part of 07D's capacity checks.

## Files worth reading

- `apps/api/src/libs/documents/extraction-contract.ts`: shared limits, safe error codes and validated result shape.
- `apps/api/src/libs/documents/extract-worker.ts`: PDF/text extraction and LangChain splitting.
- `apps/api/src/libs/documents/extraction.ts`: hard timeout, termination and result validation.
- `apps/api/src/libs/documents/ingestion.ts`: authorization, claims, chunk publication and orphan pruning.
- `apps/api/src/libs/models/knowledge-document.ts`: additive states and chunk-set schema.
- `apps/api/src/libs/documents/cleanup.ts`: cancellation deletes derived text before quota release.
- `apps/api/src/functions/schedule/handler.ts`: bounded integration with the existing scheduler.
- `apps/api/scripts/build-document-worker.cjs`: builds the worker and copies the serverless PDF.js asset for Lambda.

## Validation and rollout boundary

Local tests use actual synthetic PDFs and the real parser/splitter, covering page citations, blank pages, encryption, malformed PDFs, page/text/chunk caps, UTF-8/Unicode, headings, hashes and untrusted source instructions. Deterministic mocked boundary tests cover timeout termination, sanitized worker failures, current ownership, tenant-scoped candidates, competing claims, cancellation, retries, atomic publication and cleanup. They do not prove live MongoDB concurrency or deployed Lambda behavior.

Validation: **390 backend tests pass**, including 27 added in this slice; backend TypeScript passes. Local packaging confirms four Node 22 Lambdas, worker assets in each ZIP and successful extraction using the scheduler's unpacked worker assets. Existing web files were not changed in this slice.

No live MongoDB data, new AWS resources or application deployments are part of this step. Before enabling: exercise the upload→extraction→cancellation path against the isolated test database with a small fixture set and the deployed execution role. Deployment and feature enablement remain separate rollout actions. Rollback: turn extraction off; review ingestion is independent. Keep published chunks/source data unless the owner requests deletion.

**Next: 07D document embeddings and retrieval**, delivered in small slices. It will convert these chunks into vectors and make them eligible for evidence-grounded answers.
