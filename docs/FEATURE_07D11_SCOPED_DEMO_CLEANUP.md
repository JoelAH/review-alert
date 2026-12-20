# Feature 07D11 — Clean up only the local demo's data

## What this does

The local demo now has a **Clean up stored sample** button, available after cancelling the sample. It removes only that demo's two S3 objects, document chunks, vectors, quota reservation and synthetic user/app. If only the test app was prepared, **Clean up empty test app** retires it after confirming no document or derived data exists.

No live cleanup or database/storage write was performed while implementing this step. AI calls remain disabled. Ordinary scheduled cleanup is unchanged and is not invoked by this flow.

## Why cleanup sometimes waits

A presigned upload link remains usable until it expires. Deleting its target too early would allow the same link to recreate the file. Cleanup therefore waits until the saved upload expiry **plus the existing one-hour grace period**. Until then, it returns a waiting timestamp without deleting anything. The browser displays that time; there is no polling or automatic retry.

Cancellation still revokes use immediately through the existing document state/lease checks. Waiting to remove stored bytes does not make cancelled content available for retrieval.

## Code worth understanding

Backend: `apps/api/src/evaluation/document-demo-cleanup.ts`.

Scope comes from the verified login and the deterministic synthetic fixture. The function refuses a database other than `appalert_test`, an edited/unmarked identity, a foreign document, unexpected business records or extra documents. The source must match the fixed sample metadata/checksum and revision.

Deletion uses the existing stored-key validator and storage service:

```ts
const keys = assertStoredKeys(parent, store);
await store.remove(keys.uploadKey);
await store.remove(keys.verifiedKey);
```

These are **two exact keys**, not a bucket/prefix deletion. The dedicated dev bucket's owner/private/encryption/versioning safeguards are checked first. No customer bucket, index, collection or unrelated test fixture is dropped.

MongoDB deletion is also scoped:

```ts
const derived = { tenantId, appId, documentId };
```

Only matching `knowledge_vectors` and `knowledge_chunk_sets` are removed. The function confirms their absence before releasing that document's quota reservation. Quota release is conditional on the reservation still existing, so replay cannot subtract twice.

A cleanup lease prevents overlapping cleanup of the same document. Failure or an uncertain response stops the operation; the synthetic identity is retained until storage/derivative cleanup and empty quotas can be confirmed. Completed storage cleanup has a receipt on the cancelled document so repeat requests do not repeat quota release or needlessly delete the same objects again.

Finally, the exact synthetic user is deleted. The test identity's empty quota row and its document request windows are removed. The document's cancelled metadata tombstone is retained; setup cannot silently issue another upload for the same demo app.

## What remains deliberately

`document_demo_runs`, `ai_usage` and `ai_runs` are untouched. Removing or recreating the synthetic user must not reset AI attempt/cost controls or erase audit history. No raw source text or vectors remain after successful scoped cleanup, but document metadata is retained as a tombstone.

This is a tool for a serialized, dedicated local demo, not a general distributed production deletion service. Unexpected dependencies stop cleanup for review. If a response is lost, inspect or retry the same scoped cleanup; do not create a new paid approval or bypass checks.

The existing review evaluator's fixture-only guard stays unchanged. Removing the synthetic demo user restores that part of its prerequisite, while preserving all review evaluation fixtures.

## Browser changes and verification

- The same owner/session/local-policy guards protect the new `cleanup` action.
- Next validates waiting/success responses and requires confirmed identity removal and retained spending records before reporting success.
- The UI requests confirmation before cleanup and shows the safe waiting time.
- Tests cover exact keys/filters, grant grace, unexpected scope/dependencies, unconfirmed deletes, nonempty quota, empty setup-only cleanup and replay.

The complete API suite, focused document UI/bridge regressions and backend/production-web-source TypeScript checks pass. MongoDB, S3 and authentication boundaries remain mocked; this is not live concurrency or end-to-end browser proof.

## Live-test readiness

A read-only check of existing local configuration found:

- Web Firebase configuration exists; the API Firebase credential is not configured locally. The existing web credential can be supplied to the isolated backend process without creating a new service or printing credentials.
- Both local owner allowlists are empty. The authorized login identity must be selected before enabling the demo.
- The API has private document bucket configuration; the web process needs those expected bucket fields for grant validation.
- Neither port 8000 nor 4319 was listening during the check. No server was launched and no `.env` was changed.

The login email is the only user input requested now. Do not send passwords, cookies, service-account JSON or API keys in chat. Once the account is selected, prepare process-local configuration, resolve its verified Firebase UID, and run the AI-free browser check. A live upload will use the existing private dev bucket and create only the scoped synthetic test data. Paid embedding/search remains separate and bounded by the earlier demo guard.
