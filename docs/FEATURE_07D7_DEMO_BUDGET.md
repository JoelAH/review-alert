# Feature 07D7 — A spending limit for the staging demo

## What this step does

The document demo needs just two embedding requests: one to turn the sample document into numbers, and one to turn the search question into numbers. This step adds a reusable backend budget guard for that future demo. It is implemented and unit tested, but **not yet connected to the document APIs, scheduler or a live demo runner**.

No OpenAI call, live database write, upload, deployment, new service or configuration change was made in this step. Ordinary application AI requests still use their existing monthly quotas; this module does not change those paths.

## Why store a record in MongoDB?

A JavaScript counter disappears when the process restarts. A MongoDB record can remember which attempts were already used. The proposed `appalert_test.document_demo_runs` collection uses MongoDB's built-in unique `_id` index. No extra Search index is needed on M0. The collection has not been created by this step.

Each run has an operator-approved ID, tenant, app, actor hash and expiry. These must come from trusted backend setup, never an LLM or browser request. The approval lasts at most one hour. Reopening the same run cannot change ownership, extend expiry or reset counters.

The guard admits at most:

- One document embedding, followed by one query embedding.
- Two provider attempts in total.
- 256 cumulative conservatively bounded input tokens. The guard calculates this bound from the prepared text; callers cannot supply a smaller token count.
- The exact normalized/redacted sample document and question already defined in the staging plan.

The token bound is an admission estimate based on UTF-8 bytes plus overhead, not a token count from an invoice. Nothing is refunded based on a smaller provider-reported usage value.

## Code worth understanding

Implementation: `apps/api/src/evaluation/document-demo-budget.ts`.

The important operation is a **conditional atomic update**. MongoDB checks the limits and records the attempt together:

```ts
calls: { $lt: binding.maxCalls },
tokens: { $lte: binding.maxTokens - input.tokenBound },
[path]: { $exists: false },
```

`path` is either `attempts.document` or `attempts.query`. If that stage already exists, it cannot run again. On admission, the same database operation increments the counters and records `state: 'calling'` **before** the callback can invoke a provider.

```ts
$inc: { calls: 1, tokens: input.tokenBound },
```

If two requests arrive together, only one should match the unused-stage condition. This relies on MongoDB's single-document atomic update semantics, rather than a read followed by an independent counter update.

After a successful call, the guard marks the stage `succeeded`. The query stage requires the document stage to have succeeded. If a provider request fails, or its outcome cannot be confirmed, the attempt remains consumed and the run stops. Losing the admission response also prevents calling the provider. Losing the completion response never allows the same stage to be replayed.

The collection stores only scope identifiers/hashes, profile, counters, states and timestamps. It does not store document text, search text, vectors, provider responses, credentials or raw errors. Expired records are intentionally not automatically deleted: deleting an attempt ledger could allow the same run ID to be recreated. A future cleanup policy must preserve replay protection.

## What this does not prove yet

Ten local tests cover ownership/expiry binding, reopening, stage order, simulated concurrent admission, token/call ceilings, changed inputs and uncertain database/provider outcomes. The database is an in-memory atomic test double; these are not live MongoDB concurrency tests.

The callback interface must be wired only to an audited adapter that makes **one** provider request, with no retries or hidden batching. The existing native `invokeEmbeddings` adapter makes one fetch and has no retry loop. Normal monthly quota, authorization, storage checks and feature flags must remain in force when integrating it. Do not expose `open()` as an endpoint or automatically issue new run IDs after an error.

This module alone does not cap existing UI or scheduler calls. Before a live demo, the isolated runtime must route every demo provider request through this guard, bind one approved run ID to the authenticated staging scope, disable unrelated jobs, and verify the real MongoDB behavior. There is no new execution command in this step.

## Next step and rollback

Prepare the isolated local runtime/session and connect the guard at the provider boundary while preserving existing application quotas. Then review the concrete demo before paid execution. No paid execution is enabled here.

Rollback: leave the module unused. No existing route, model, environment variable or runtime behavior was changed.
