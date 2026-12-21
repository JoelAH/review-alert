# Feature 07D8 — Connect the demo budget to real backend services

## What changed

The previous step built a spending guard. This step connects it to the existing document-embedding and search services through an **internal local backend adapter** in `apps/api/src/evaluation/document-demo-runtime.ts`.

It does not launch an HTTP server, create a connection or user fixture, verify a browser session, upload/extract a file, run a scheduler, deploy anything or make a paid call by itself. No live infrastructure/data/configuration changes were made during this step. The authenticated launcher and browser end-to-end demo remain unfinished.

The adapter requires an already connected, dedicated local process using `appalert_test`, a prepared sample document and a UID obtained from the existing session verifier. It rejects Lambda execution, a non-development environment, missing local opt-in, and active review jobs, classification, review search, background extraction/cleanup or trace export. It does not mutate process configuration or turn those features off on the operator's behalf.

The document must belong to the approved tenant and app and have the SHA-256 of the exact fixed sample file. Its state must be `chunked`. The document ID now becomes part of the durable run binding, so restarting cannot swap it for another document. The same authorization and connection checks run again before each operation and paid provider entry.

## The useful learning idea: dependency injection

Normally a backend service calls the standard embedding function. For this demo, we pass the service a function that first checks the small run budget, then calls that same standard provider.

```ts
return budget.execute(stage, texts[0], text => invokeEmbeddings([text]));
```

This is **dependency injection**: supplying a function to use, instead of hardcoding it inside the service. It lets us add the demo guard without duplicating the actual document-processing logic. The adapter accepts only one text per provider request; existing budget validation enforces the fixed prepared text, two-attempt ceiling and cumulative 256-token bound.

Document embedding already supported an internal provider parameter. Search now supports one too, passed through `searchDocuments` → `embedSearchQuery` → provider. These are backend function arguments; users and LLMs cannot select them through JSON. Existing API calls keep their default provider and behavior.

## What still happens before the demo provider runs?

The existing services still perform their usual authorization, feature checks, deadlines, usage reservations, storage checks and index-readiness checks where applicable. They still save vectors, settle monthly usage, and retrieve/hydrate current authorized evidence. The guard sits at the final provider boundary, inside those existing controls.

For search, the flow is:

```text
Approved app/document + fixed question
  → normal authorization and ready-data/index checks
  → monthly quota reservation
  → demo attempt/token admission
  → one standard embedding request
  → normal usage settlement and real vector retrieval
```

If monthly admission fails, the demo provider is never entered. If the demo guard rejects an attempt, there is no fallback to an unguarded provider. Existing monthly accounting remains conservative on uncertain errors; the small demo allowance is not refunded or reset.

## Cache hits

Valid cached embeddings should save money. If the real document embedding service reports completion without needing a provider request, the adapter can record zero-cost document completion. That allows the subsequent search stage without charging a document attempt. It cannot overwrite an existing `calling`/uncertain document attempt or unblock a failed run.

A cached query likewise uses the existing search cache and does not call the demo provider. Two calls is a maximum, not a requirement to spend twice.

## Files and tests

- `apps/api/src/evaluation/document-demo-runtime.ts`: scope-restricted local adapter exposing only `embedDocument(deadlineAt)` and `search(deadlineAt)`.
- `apps/api/src/evaluation/document-demo-budget.ts`: optional durable document binding and zero-cost completion after successful processing.
- `apps/api/src/libs/search/{search-documents,query-embedding}.ts`: internal provider injection, with normal defaults preserved.
- `apps/api/.env.example`: local opt-in defaults false; no actual environment file changed.

Tests cover runtime isolation, document/actor binding, reauthorization, connection changes, batch rejection, no fallback on denial, cache handling, monthly quota ordering/settlement, and preservation of the existing search contract. Runtime orchestration tests mock the business-service boundaries; separate search tests exercise the real query helper with mocked provider/DB boundaries. Budget concurrency remains simulated. These checks do not prove a live MongoDB/browser/Atlas run.

## Next step

Prepare the authenticated launcher and scoped test user/app/document setup in a dedicated local process. It must select the explicit staging URI with auto-create/indexing disabled, preserve existing evaluation fixtures, and avoid calling the general scheduler. Review the concrete demo before executing paid calls. There is no new live execution command in this step.

Rollback: leave the internal adapter unused and keep `DOCUMENT_DEMO_RUNTIME_ENABLED=false`. Existing endpoints continue to use their default provider.
