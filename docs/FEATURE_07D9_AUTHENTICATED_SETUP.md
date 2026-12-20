# Feature 07D9 — Authenticated local test-data setup

## What this does

The new `documents:demo-setup` command prepares a synthetic user/app in `appalert_test` for a future document demo. It verifies the existing Firebase session first and then connects explicitly to the test database. It never uses `DB_URI` as a fallback.

This step implemented and locally tested the command. **No real session was read, no live fixture was created, and no AI call was made.** The browser server, document upload/extraction, fixture cleanup command and paid demo execution are still separate unfinished work. This launcher does not yet invoke the 07D8 embedding/search adapter.

## Why the test user is needed

The real backend checks which apps belong to a logged-in user. A separate database does not automatically contain your user or apps. This command creates one synthetic app under a test user using the verified login UID, so those normal authorization checks can run against isolated test data.

It creates synthetic metadata only: an `example.invalid` email and app URL. It does not copy your production user, email, apps or reviews. Stable IDs derived from a hash of the verified UID allow repeated preparation to recognize the same fixture.

If a user with the same UID/ID already exists and does not exactly match this fixture, preparation stops. It does not append an app to that user, overwrite fields or reset quotas. Existing matching fixtures are reused without edits. Other records and existing review evaluation fixtures are left untouched.

## Code worth understanding

Source: `apps/api/src/evaluation/document-demo-launcher.ts`.

Authentication happens **before** connecting or writing:

```ts
const uid = await authenticateSession({ authorization: `Bearer ${cookie}` });
```

This reuses the existing revocation-checked Firebase verifier. The user ID is derived from the verified session, not an argument supplied by an LLM or browser body.

The database selection is explicit:

```ts
await mongoose.connect(settings.uri, {
  dbName: 'appalert_test',
  autoCreate: false,
  autoIndex: false,
  retryReads: false,
  retryWrites: false,
  // Short connection/socket timeouts are also configured.
});
```

Automatic collection/index initialization is disabled. The explicit native `insertOne` may create `users` if absent, but creates no indexes. That insert is the only possible data write: one user with one embedded app. Storage metadata must show headroom under the explicit test-database allocation before insertion.

The built-in `_id` uniqueness prevents two simultaneous preparations for the same stable identity from creating two records. A duplicate-key result is read and verified. Other ambiguous write errors stop without automatically retrying or deleting data.

## Commands

Safe offline preview from the repository root:

```sh
npm run documents:demo-setup -- --plan
```

The optional setup mode has this shape:

```sh
npm run documents:demo-setup -- --prepare \
  --session-file /absolute/private/session-file \
  --out /absolute/private/new-setup-report.json
```

It requires `NODE_ENV=development`, `DOCUMENT_STAGING_FIXTURE_APPROVED=true`, explicit staging settings and positive storage allocation. It refuses Lambda execution and a process that already has a MongoDB connection. These process-local settings are not automatically enabled or deployed.

The session credential must be in a regular local file owned by the process user with owner-only permissions (for example 0600). Symlinks, public/group-readable files and oversized/invalid contents are refused. Do not put credentials in command arguments, this guide, Git, or chat. A browser-based authentication bridge has not been built in this slice; no manual credential extraction is requested here.

The output report is created exclusively with mode 0600 before external work. Existing output files are not overwritten. It contains hashed identity/scope IDs but no session, raw UID, email, connection URI or provider key. It creates no run ID, paid approval, expiry or budget ledger; repeating setup cannot issue a new spending allowance. Preparation has no `--run` mode and cannot invoke an embedding model.

## Evaluation compatibility and cleanup

The existing review retrieval evaluator deliberately refuses unrelated user records. While this marked document-demo user exists, that evaluator will refuse its fixture-only check. Its safety rule was not weakened. Before rerunning the review evaluation, first remove only this exact marked user after its document, vector, quota and storage cleanup has been verified. There is no broad deletion or new cleanup implementation here; review the exact scope before live preparation.

## Verification and next step

Eleven tests cover offline/no-paid modes, private session-file handling, stable synthetic IDs, insert-only/idempotent behavior, collisions, storage headroom, uncertain writes, authentication ordering, sanitized reports, and explicit connection settings. Network boundaries are mocked; this is not live authentication or MongoDB concurrency proof.

Next: implement the local browser authentication bridge and scoped upload/extraction/cleanup path. Then perform reviewed test-data preparation and the separately bounded AI demo. Nothing in this step changes production or spends AI credits.
