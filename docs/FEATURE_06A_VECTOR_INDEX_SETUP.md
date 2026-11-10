# Feature 06A — Vector index definition and readiness check

Completed locally on 2026-11-10. This is the first small part of Feature 06, not the complete search feature. No database connection, index creation, infrastructure change, or model call was performed.

## What this step means

Feature 05 prepares vectors: 512 numbers for each eligible review. A **vector index** is MongoDB's structure for finding nearby vectors efficiently.

This step defines that structure and adds a read-only diagnostic command. The retrieval service, query embeddings, API, and search screen come in separate reviewable steps.

## The important code

`apps/api/src/libs/search/vector-index.ts` defines:

```ts
{ type: 'vector', path: 'vector', numDimensions: 512, similarity: 'cosine' }
```

- `path` is the field containing our stored number array.
- `numDimensions` must match the embedding profile.
- `cosine` is the similarity method used to compare vector directions.

The definition also includes filter fields: `tenantId`, `appId`, `sourceType`, `profileId`, `status`, `rating`, `category`, `reviewDate`, and `appVersion`. These let the future query restrict its candidate set before similarity search. They do not enforce authorization by themselves; Feature 06B must supply server-derived ownership filters and recheck canonical review access/revisions.

The target collection is **ai_evidence**, index name **review_evidence_vector_v1**, index type **vectorSearch**. The definition reads the dimensions from the existing embedding profile rather than maintaining a second configuration value.

## Try it without connecting to anything

From the repository root:

```sh
npm run search:setup
```

Or explicitly:

```sh
npm run search:setup -- --definition
```

This prints the index definition JSON. It does not need MongoDB credentials or an OpenAI key and does not create an index. For JSON output without npm's script headings:

```sh
npm run --silent --workspace @appreviewquest/api search:setup -- --definition
```

## Optional read-only diagnostic — not run against your database here

Configure these variables deliberately in your shell or a trusted local environment loader:

```env
AI_SEARCH_DIAGNOSTIC_ENABLED=true
AI_SEARCH_DIAGNOSTIC_DB_URI=YOUR_EXPLICIT_MONGODB_URI_WITH_DATABASE_NAME
AI_EMBEDDING_MAX_DB_BYTES=YOUR_VERIFIED_DATABASE_ALLOCATION_IN_BYTES
```

Then:

```sh
npm run search:setup -- --check
```

The CLI does not load `.env` automatically and never falls back to the application's `DB_URI`. Prefer a read-only database user. Diagnostic credentials are not injected into Lambda. No credential, hostname, review text, review ID, or vector values appear in the report.

`apps/api/src/libs/search/readiness.ts` inspects:

| Check | Meaning |
| --- | --- |
| MongoDB version | Meets our conservative pilot baseline of 7.0.2 or newer; this does not identify the Atlas tier |
| `dbStats` data/index bytes | Below 70% of the explicitly configured allocation; not a guarantee of Search memory/performance or billing footprint |
| Matching ready evidence | Rows use the current profile/model/dimensions/pipeline version |
| Shape/profile consistency | Counts ready-profile rows with incorrect metadata or vector array length; not a full vector-value or semantic-quality audit |
| Existing index | Correct name, vector type, dimensions, cosine method, and required filter paths |
| Index status | Requires `READY` and `queryable: true`; a queryable stale/building index is insufficient |

Restricted/unsupported commands remain **unknown**, not success. If Search index inspection fails, check the Atlas UI. The count of Search indexes on this collection is not the count across the cluster.

`readyForLiveSearchTest: true` means the inspected prerequisites passed. It does not enable search or certify production readiness. The report always retains manual checks for the actual Atlas tier/storage allowance, cluster-wide index slots, and an authorized retrieval test. Exit status zero means a report was produced, not that every prerequisite passed.

All database operations in this command are reads: build information, statistics, counts, aggregation, and index listing. The connection disables automatic collection/index creation and bounds timeouts. There is no create/update/delete-index operation or model invocation in this step.

## Atlas UI setup for a later approved development change

MongoDB documents Free-cluster Vector Search index creation through the [Atlas UI](https://www.mongodb.com/docs/vector-search/troubleshooting/). Before creating anything:

1. Select the intended development cluster/database and confirm available space.
2. Check all Search/Vector Search indexes across the cluster. Free clusters have a combined limit of three. See [compatibility and limits](https://www.mongodb.com/docs/search/deployment/feature-compatibility/).
3. Select `ai_evidence`, manually generated vectors, type `vectorSearch`, and name `review_evidence_vector_v1`.
4. Use the definition printed by the command. It references the vectors our app generates; automatic embedding is not required.
5. Wait for `READY`/queryable, inspect the definition, and run diagnostics again.

These are instructions, not actions already taken. The actual cluster, permissions, available slots, and performance remain unverified. An absent evidence collection or zero ready vectors is expected if Feature 05 has not been enabled. Do not enable backfills or paid calls just to make a readiness report pass.

The [index documentation](https://www.mongodb.com/docs/vector-search/indexes/vector-search-type/) describes vector/filter fields. The [index-listing documentation](https://www.mongodb.com/docs/manual/reference/operator/aggregation/listsearchindexes/) describes statuses and permissions. The existing normal review feed is unchanged.

## Verification

Fourteen new tests cover definition/profile compatibility, required ownership filters, incompatible dimensions, index states, unavailable inspection, storage pressure, safe output, and explicit diagnostic configuration. All 157 API tests pass. API TypeScript checking and the offline definition command pass.

No dependencies, Lambda handlers, deployed resources, or web behavior changed. No live MongoDB/Atlas or inference calls were made. The full web build was not repeated because this addition is isolated administrative backend code.

## Smaller next steps

| Step | Scope | Status |
| --- | --- | --- |
| 06A | Index definition and read-only diagnostic | Complete locally; live inspection pending |
| 06B | Backend retrieval using an existing query vector, ownership filters, and canonical review validation | Next; not implemented |
| 06C | Budgeted query embedding and authenticated search API | Planned |
| 06D | Search interface, exact-keyword/hybrid behavior, and retrieval evaluation | Planned; can be split further |

Stop here for review and explanation before implementing 06B.
