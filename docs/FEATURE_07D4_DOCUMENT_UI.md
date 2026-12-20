# Feature 07D4 — Use documents from the dashboard

## What you can do

The owner pilot now has a **Documents** dashboard tab. Select an app to:

- Upload a private PDF, TXT or Markdown file, up to 5 MiB.
- View processing status and manually refresh it.
- Finish an interrupted upload or remove a document after confirmation.
- Resume processing or reindex using saved results by default.
- Explicitly allow AI calls when missing search data needs to be prepared.
- Search documents and read matching passages with filename/page/heading citations.

This is the UI and proxy implementation. It stays disabled by default. It was tested locally with mocked external boundaries; it has not been deployed or proven through a real browser/S3/Atlas flow. No AI credits were spent.

## Where the work happens

```mermaid
flowchart LR
  A[Documents dashboard] -->|Session cookie; metadata only| B[Thin Next.js proxy]
  B -->|Verified session and private gateway key| C[Existing Lambda APIs]
  C --> D[MongoDB ownership, quotas and status]
  C --> E[Background extraction and embedding workers]
  C --> F[Scoped Atlas document search]
  A -->|File bytes; short-lived checked grant| G[Private S3 bucket]
```

Next.js does not parse PDFs, store file bytes, generate embeddings or investigate feedback. Those remain in the API/Lambda code from earlier slices. The browser computes a small file checksum using its built-in cryptography API and uploads the binary directly to S3.

The browser never receives the gateway key or a session bearer header. The Next.js proxy obtains the server-held session cookie, verifies it with Firebase, and supplies authentication only to the configured backend. A presigned upload URL is a short-lived bearer capability; it is used only for the selected upload and is not put in logs, links or persistent client storage.

## Code worth understanding

### 1. File bytes bypass Next.js

`apps/web/src/lib/documents/client.ts` validates the file size/type, hashes it, requests an upload grant and then sends:

```ts
await fetch(grant.upload.url, {
  method: 'PUT',
  body: file,
  headers: grant.upload.headers,
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
  signal,
});
```

App cookies, backend keys and session headers are excluded from this S3 request. The server proxy checks the exact configured bucket, region, expected owner, app/document path, checksum, create-only condition and allowed headers before relaying the grant. Completion then goes through the authenticated proxy so the backend can inspect the real stored bytes. Selecting a file alone does not upload it; the user submits the form.

### 2. A thin authenticated proxy

`apps/web/src/lib/documents/proxy.ts` backs these fixed same-origin routes:

| Browser route | Backend operation |
| --- | --- |
| `GET /api/documents?appId=…` | List owned metadata. |
| `POST /api/documents` | Create a bounded upload grant. |
| `POST /api/documents/{id}/complete` | Verify/complete upload. |
| `DELETE /api/documents/{id}` | Revoke document use and request cleanup. |
| `POST /api/documents/{id}/process` | Queue validated recovery/reindex intent. |
| `POST /api/documents/search` | Search documents in authorized apps. |

Mutations require an exact same-origin `Origin` header. Session verification and the owner pilot check happen before forwarding. The proxy rejects arbitrary paths, caller tenant/model/vector fields, unexpected query parameters, oversized JSON and redirects. It validates and allowlists successful responses; errors never relay upstream bodies or credentials. All responses are `no-store`.

The browser-safe contracts are in `lib/documents/contract.ts`. They import no backend code or provider SDK. Backend authorization remains mandatory: hiding a button or validating a browser request is not a tenant boundary.

### 3. Recovery does not silently spend credits

Opening the recovery dialog creates a request UUID and copies the document's processing version. The paid-call checkbox starts unchecked. After submission, retries keep the same request and approval value rather than generating a new job. To change the choice after an uncertain response, close the dialog and refresh status first.

The default request contains:

```ts
{
  requestId: crypto.randomUUID(),
  expectedVersion: doc.processingVersion,
  operation: 'resume-embeddings',
  allowPaidEmbeddingCalls: false,
}
```

The product checkbox says **“Allow AI calls to finish preparing this document.”** Its explanation includes possible repeat charges when an earlier call lost its result. The backend still enforces quotas and records the decision. Removing a document has its own confirmation.

## Status, privacy and cost

Status labels distinguish an unfinished upload, queued extraction, permission needed and published search data. A document can remain ready for search while its update is processing. Background jobs currently run on a schedule, so the UI explains that preparation can take a few hours.

There is no automatic polling or search-as-you-type. Listing runs when an app is selected, after relevant actions, or when the owner presses **Refresh status**. Search runs only on explicit submission. Requests can be aborted, duplicate submissions are prevented, and generation checks discard late responses after the account/app scope changes.

Document text, filenames and headings render as escaped React text. Markdown/HTML in a source is not executed or converted into arbitrary links. Search results are labelled as selected evidence, not an AI-written answer or complete statistics. No download/viewer endpoint was added; citations identify the original filename and page/heading.

An uncertain upload is not automatically repeated. Its draft can appear in the list for **Finish upload** or removal. Existing expiry, quotas and backend cleanup still apply.

No additional package, hosting service or cloud resource was introduced. Enabled usage consumes existing web/API/S3/MongoDB resources and any permitted AI calls.

## Flags and rollout boundary

Web configuration, all server-only:

- `DOCUMENTS_UI_ENABLED=false` plus the existing `AI_OWNER_UIDS` allowlist gates the tab, page and proxy.
- `DOCUMENT_UPLOADS_ENABLED`, `AI_DOCUMENT_SEARCH_ENABLED` and `DOCUMENT_RECOVERY_ENABLED` separately gate actions and should match the intended backend rollout. Owned listing/removal remain available with uploads disabled when the UI pilot is enabled.
- Existing `REVIEW_API_URL`, `BACKEND_API_KEY` and Firebase session verification settings are reused.
- `DOCUMENT_BUCKET_NAME`, `DOCUMENT_BUCKET_REGION` and `DOCUMENT_BUCKET_OWNER` validate the exact upload destination. They are required for new grants, not listing/search/removal. Never rename secrets with `NEXT_PUBLIC_`.

This step changed only the example/test configuration, not ignored local credentials or flags. The backend must be deployed/configured with the scoped role, the document vector index verified, and background flags/budgets set before a pilot can work end to end.

The prepared S3 template permits a configured `AllowedOrigin` (the existing dev setup used the production website origin). Localhost or a separate staging origin must be explicitly reviewed/configured before browser uploads there can succeed. No CORS or infrastructure update was made here. Do not bypass CORS by routing binary uploads through Next.js.

Next rollout step: prepare a tiny isolated staging demonstration with a strict explicit AI-call/token budget, then obtain any required index/deployment/CORS authorization before changing those resources. File upload, actual deployed identity/permissions, MongoDB concurrency, vector relevance and browser behavior remain staging gates. Recovery's safe defaults do not replace those checks.

## Main files and checks

- `components/dashboard/ProductDocuments.tsx`: forms, status, confirmations, safe evidence display and stale-response protection.
- `components/dashboard/DashboardTabs.tsx` and `app/dashboard/{layout,documents/page}.tsx`: gated navigation/page. Explicit tab values keep navigation correct when review search is hidden.
- `lib/documents/{access,contract,client,proxy}.ts`: server flags, DTO validation, direct upload client and authenticated forwarding.
- `app/api/documents/[[...segments]]/route.ts`: fixed-route dispatcher, using the proxy's operation allowlist.

Local tests cover direct upload without app credentials, exact destination validation, session/CSRF checks, disabled actions, response stripping, malformed/out-of-scope responses, default and explicit AI permission, stable request IDs, removal confirmation, plain-text rendering, account changes and accessibility.

Validation: **69 focused web tests pass**, including 26 added in this slice and existing review-search regressions. The baseline independently passes **498 backend tests and 136 web regression tests**; those web groups overlap. Whitespace checks pass. No backend behavior changed in this slice.

Production web source typechecks. The repository-wide web typecheck still reports the existing 170 errors in older test files; this feature adds none. No full green web production build or real browser end-to-end result is claimed.

Rollback: turn off `DOCUMENTS_UI_ENABLED` to hide/block the web entry points. Disable individual backend/background flags as needed for already queued work. Existing review functionality stays independent.
