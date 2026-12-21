# Feature 07B — Private document uploads with S3

## Current status

The backend code is ready locally. Following owner approval, the dedicated **dev bucket, bucket policy, and managed access policy are created** in us-east-1. Stack `appreviewquest-document-storage-dev` reached CREATE_COMPLETE. **The application API/execution role has not been deployed, and upload/cleanup flags remain disabled.**

The initial read-only inventory did not establish a suitable existing project bucket. The owner first selected preparation, then approved the next creation step. The [real storage smoke report](benchmarks/FEATURE_07B_STORAGE_SMOKE.json) now records **13 passing checks** with a **56-byte synthetic file**. All three unique test object keys were removed and confirmed absent. No customer document was used.

No model calls or document embeddings were used. PDF parsing and document RAG are later slices.

## The flow

```mermaid
flowchart LR
  Client[Client hashes file] -->|Metadata and SHA256| API[Authenticated document Lambda]
  API -->|Owned app and quota checks| Mongo[MongoDB document metadata]
  API -->|Five-minute signed PUT| Client
  Client -->|Exact bytes and required headers| Pending[Private S3 uploads prefix]
  Client -->|Complete document ID| API
  API -->|Bounded read and integrity check| Pending
  API -->|Create-only protected copy| Verified[Private S3 documents prefix]
  API -->|uploaded_unverified| Mongo
  Scheduler[Existing two-hour schedule] --> Cleanup[Expired/cancelled upload cleanup]
  Cleanup --> Pending
  Cleanup --> Mongo
```

The binary travels directly from client to S3, avoiding API Gateway's binary payload limits. The backend reads at most the reserved file size, capped at 5 MiB, for completion checks. It stores metadata in MongoDB, not the binary.

Next.js does no upload processing. The UI/server proxy will be connected in a later slice; backend API keys must remain server-only.

## New API routes

All routes require the existing API Gateway key plus a verified Firebase session in the Authorization bearer header. The backend derives tenant identity from that session's user record and checks internal app ownership.

| Route | Purpose |
| --- | --- |
| `POST /documents` | Validate metadata/hash, reserve quota, return a signed S3 PUT grant |
| `POST /documents/{documentId}/complete` | Verify the uploaded file and save a protected copy |
| `DELETE /documents/{documentId}` | Revoke document state and request cleanup |
| `GET /documents?appId=...` | List up to 50 scoped metadata records, excluding fully cancelled records |

Initiation requires `appId`, `filename`, `contentType`, `sizeBytes`, and the file's hexadecimal `sha256`. The file hash can be computed locally; no LLM is involved. Other operations accept no client storage keys, bucket names, tenant IDs, or ready-state flags.

Metadata requests are bounded to 4 KiB. Responses are `no-store`. List responses exclude signed grants and storage/checksum internals. Failure responses/logs contain safe status information instead of raw SDK errors, filenames, keys, or signed URLs.

## Code worth learning

### 1. Limit what a signed URL can upload

In `apps/api/src/libs/documents/storage.ts`:

```ts
new PutObjectCommand({
  // Server-owned bucket, account, and key omitted here for brevity.
  ContentLength: spec.sizeBytes,
  ContentType: spec.contentType,
  ChecksumSHA256: spec.checksumSha256,
  IfNoneMatch: '*',
  ServerSideEncryption: 'AES256',
});
```

The real signer signs content length/type, the create-only condition, and checksum headers. Expiry is at most five minutes and never extends the draft's original upload window. The caller cannot change the destination or file content without invalidating the request/checksum. AWS documents [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) and the [SDK signing options](https://github.com/aws/aws-sdk-js-v3/blob/main/packages/s3-request-presigner/README.md).

The returned headers must accompany the upload. Browser code must send the actual File/Blob with its known size; the browser supplies Content-Length automatically. Do not attempt to set that forbidden browser header manually. Real browser/CORS verification remains a rollout gate.

### 2. Verify actual bytes before accepting the upload

In `apps/api/src/libs/documents/uploads.ts`:

```ts
const bytes = await store.read(keys.uploadKey, specFor(doc));
const checked = inspectDocumentUpload(metadata, bytes);
await store.seal(keys.verifiedKey, bytes, specFor(doc));
```

This shortened excerpt shows the sequence. The adapter checks actual object content type/length, bounds streaming memory, and recomputes SHA256 against the reserved checksum. The service independently checks the digest and runs 07A's byte-envelope checks.

PDF header/EOF checks are still preliminary. They do not establish PDF validity, encryption/page limits, safe extraction, or absence of hostile content. The state is **`uploaded_unverified`**, never `ready`. The bounded parser/ingestion worker in 07C must validate before indexing.

### 3. Separate temporary and protected objects

The backend generates keys from trusted scope and an opaque document ID:

```text
uploads/{tenantId}/{appId}/{documentId}/source
documents/{tenantId}/{appId}/{documentId}/1/source
```

The browser only receives permission for the first object. Completion writes the verified bytes to the second with `If-None-Match: *`. On a retry, an existing protected copy is accepted only after its bytes match the reserved checksum. An upload link cannot replace the protected copy. Original filenames are display metadata, never object paths.

## Ownership, concurrency, and resource limits

- New uploads/completion require `DOCUMENT_UPLOADS_ENABLED=true` and the existing pilot owner allowlist. All operations require authenticated account/app ownership. Owned listing/cancellation remain available if uploads are disabled or pilot eligibility is removed.
- Initiation/completion admit ten requests per tenant per fixed UTC minute. This is a database-backed window shared across Lambda instances, not an unlimited in-memory limiter.
- Existing limits remain: 20 reserved documents, 50 MiB declared source bytes per tenant, 5 MiB per file. Pending/failed attempts retain quota until safe cleanup. Temporary plus protected copies can briefly double physical S3 bytes; MongoDB accounting is logical source bytes.
- Completion uses a conditional 60-second lease. App ownership is checked again before accepting completion. Cancellation clears the lease/state; a late completion cannot publish a cancelled record.
- Signatures are bearer permissions until expiry. They are not revocable by changing a MongoDB flag. Create-only writes, checksum binding, separate protected objects, delayed cleanup, and lifecycle backstop limit replay effects.
- S3 SDK operations use no automatic retries and explicit read/write timeouts. Optional cleanup failure does not prevent the existing review scheduler from running.

## Cleanup behavior

The existing scheduled Lambda calls document cleanup only when `DOCUMENT_CLEANUP_ENABLED=true`, with a short separate work budget. No new scheduler, queue, or always-on worker was added.

Cleanup considers expired pending/failed/cancelled attempts only after the original upload window has been expired for an hour. It claims a cleanup lease, verifies the stored bucket/keys match deterministic tenant/app/document scope, deletes temporary/protected objects, releases that exact quota reservation idempotently, and records cancellation/cleanup completion.

This means cancellation immediately revokes document eligibility, but storage allowance is not released instantly. In the small pilot, the hourly grace plus the existing two-hour schedule normally results in cleanup within a few hours. Failure keeps quota reserved for a later safe retry. Batch limits/backlog must be monitored as usage grows; no universal 24-hour SLA is established by unit tests.

Ambiguous-create reservations older than 24 hours are released only after confirming the tenant-owned document is absent. No signed grant is issued before a persisted document exists. Old rate windows are pruned, and cancelled metadata is retained for 30 days after quota release.

Successful uploads retain their protected object for the upcoming ingestion step. Their temporary object expires through the bucket's upload-prefix lifecycle. S3 lifecycle expiry is asynchronous and rounds to day boundaries: its one-day rule is a late-orphan backstop, not exact deletion at hour 24. Future retrieval must continue to enforce current document state/ownership independently of physical deletion.

## Created dev infrastructure

`apps/api/infra/document-storage.yml` contains:

- A dedicated bucket named from account/region/stage, separate from deployment packages.
- All four S3 public-access blocks, ACLs disabled with BucketOwnerEnforced ownership, and SSE-S3 encryption.
- HTTPS-only bucket access and create-only writes for document prefixes.
- CORS permitting PUT from one configured HTTPS origin, defaulting to the existing website.
- A one-day temporary-upload lifecycle and incomplete-multipart cleanup.
- An unattached managed policy limited to bucket safeguard inspection and Get/Put/Delete on the two document prefixes.
- Bucket retention on stack removal to prevent accidental data loss. Removing the stack is not a safe data-cleanup/rollback procedure.

The API configuration conditionally creates a document execution role only when `DOCUMENT_STORAGE_POLICY_ARN` is provided. Only the document Lambda and existing cleanup scheduler receive that role. Review collection and semantic-search functions keep their prior role. With no policy configured, those functions retain the original role and storage remains disabled.

Serverless v3 does not accept a conditional function-role object in its configuration schema. The conditional role is therefore applied through CloudFormation resource extensions, like the existing Node 22 runtime overrides. Packaged output was checked explicitly.

## Configuration and approval gate

The approved dev storage stack outputs have been saved in the ignored local `apps/api/.env`. Only these four resource settings were added; existing DB_URI/provider credentials and application flags were verified unchanged. For a separately approved application deployment, the configuration is:

```dotenv
DOCUMENT_BUCKET_NAME=BUCKET_OUTPUT
DOCUMENT_BUCKET_REGION=REGION_OUTPUT
DOCUMENT_BUCKET_OWNER=ACCOUNT_ID_OUTPUT
DOCUMENT_STORAGE_POLICY_ARN=POLICY_ARN_OUTPUT
DOCUMENT_UPLOADS_ENABLED=false
DOCUMENT_CLEANUP_ENABLED=false
```

Do not put static AWS credentials into the application or public frontend settings. Lambda uses its execution role. Before granting uploads, the adapter checks bucket public-access blocks, ACL-disabled ownership, SSE-S3 encryption, no versioning, and the upload-prefix lifecycle; successful checks are cached for 60 seconds. The expected bucket owner is bound on S3 operations.

Dev storage creation and the tiny real S3 adapter check are now complete. Before application enablement, deploy/configure the scoped dev application role with separate authorization, verify authenticated API/browser uploads with an authorized test app, and test actual MongoDB quota/cancellation behavior. Keep the existing review deployment bucket untouched. Storage-only checks do not prove the complete application integration.

The dev storage stack was created with the template's required `CAPABILITY_IAM`. The policy is available for the future application role, but no role attachment/application deployment was performed. Tiny synthetic objects were created only for the smoke test and then removed. No production environment/data or existing bucket was changed. Enable cleanup before admitting pilot uploads; keep cleanup permissions/configuration in place when disabling new uploads to drain pending work.

## Cost expectations

The new dev bucket/policy exist, and S3 requests are billable according to actual account usage. The synthetic test objects were removed, so they do not retain storage. No model API calls were made. The existing storage/request estimates below remain estimates rather than a measured AWS invoice.

For a small us-east-1 pilot, illustrative gross S3 Standard rates are $0.023 per GiB-month, $0.005 per 1,000 writes, and $0.0004 per 1,000 GET/HEAD requests, consistent with current [AWS pricing](https://aws.amazon.com/s3/pricing/) and [AWS's published pricing example](https://aws.amazon.com/blogs/storage/run-spark-31-faster-and-optimize-compute-costs-with-amazon-s3-express-one-zone-on-amazon-emr/). Recheck the selected region/account before deployment.

At those rates, 50 MiB retained is approximately $0.0011/month in source storage, or about $0.0022 with an equal temporary copy. One hundred successful uploads involve roughly 200 file writes and 100 validation reads, around $0.00104 in those object requests, before bucket safeguard checks, cleanup, transfer, and compute/log costs. Ten fully allocated tenants are approximately $0.011/month in retained source storage before temporary copies and requests. These are small-pilot estimates, not a total AWS bill or a hard spending cap.

No permanent free allowance or promotional credits are assumed. Lambda/API Gateway/CloudWatch/data transfer remain separately billable according to actual usage and account eligibility. SSE-S3 avoids introducing a separately managed KMS key, and this dedicated MVP bucket is deliberately unversioned to avoid accumulating object versions.

## Verification and rollback

- **45 new tests; all 361 API tests pass.** New checks cover actual SDK signing with dummy credentials, fixed headers, unsafe bucket configuration, bounded reads/hash mismatch, protected-copy retries, ownership/grant races, cancellation, cleanup retries/scope/orphans, authentication, safe errors, and scheduler isolation.
- Backend TypeScript checking and dependency inventory pass. AWS packages `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` are direct dependencies pinned to 3.1037.0. npm changed AWS/Smithy/XML transitive resolution/hoisting; other direct app dependency versions were retained.
- **136 focused web regression tests pass.** No web implementation changed in this slice; the full web suite is not claimed green.
- Placeholder-only packaging passes for four Node.js 22 Lambdas. Packaged checks verify four private document routes, disabled flags, conditional document-only roles, and absence of environment files in archives.
- Initial AWS `ValidateTemplate` succeeded without provisioning; subsequent owner-approved resource creation and the real S3 check are recorded below. Browser/deployed-role/MongoDB concurrency verification remains pending application rollout, rather than bucket creation.

### Subsequent live storage check

After owner-approved creation, `apps/api/src/evaluation/document-storage-smoke.ts` exercised the real SDK adapter with the operator AWS identity. Its dedicated-dev-bucket guard and explicit enable flag prevent accidental production targeting. Two guard tests bring the backend total to **363 passing API tests**; backend TypeScript checks pass.

```sh
DOCUMENT_STORAGE_SMOKE_ENABLED=true npm run documents:storage-smoke -- --out /private/tmp/document-storage-check.json
```

The CLI requires configured document outputs and exactly the template's dev bucket name. It writes a new private report without overwriting existing output. Do not run it as a production availability monitor or repeatedly as a benchmark: it intentionally makes a handful of real S3 requests.

Verified live: bucket public-access/ownership/encryption/lifecycle safeguards; real CORS preflight for the configured website; signed upload; size/checksum readback; text envelope check; overwrite rejection; wrong-checksum rejection; protected-object creation and idempotent retry; anonymous GET rejection; and deletion/absence of every test key. All 13 checks passed. No signed URLs, credentials, account IDs, bucket names, or policy ARNs appear in the committed report.

The run had `OPENAI_API_KEY` blank and made **zero model API calls**. It did not contact MongoDB or invoke a deployed Lambda. Real execution-role permissions, Firebase authentication, MongoDB quotas/cancellation concurrency, and browser upload integration remain rollout checks; an HTTP CORS preflight is not a full browser UI test. Upload/cleanup flags remain off.

Rollback by disabling new uploads/completion, retaining authorized metadata and cleanup permissions, and letting cleanup drain incomplete work. Existing review/AI behavior remains independently gated. No extraction, vector, or customer-data migration was performed.

**Next implementation slice: 07C — bounded PDF/text extraction and chunking.** Dev storage is now verified at the adapter/protocol level. Application deployment/enablement remains a separate authorized rollout action.
