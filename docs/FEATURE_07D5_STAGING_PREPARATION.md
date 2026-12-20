# Feature 07D5 — Prepare a tiny document demo safely

## What happened in this step

Prepared a small, repeatable demo plan and a read-only checker. **The actual end-to-end demo has not run.** There were no AI calls, uploads, fixture/database writes, index changes, deployments or CORS updates.

The read-only check used the existing connection credentials with the database explicitly selected as `appalert_test`. It did not change `DB_URI`, saved credentials, feature flags or deployment configuration. The OpenAI and LangSmith keys were blank in the checking process.

## Initial read-only findings (before the approved 07D6 update)

Follow-up: [07D6](FEATURE_07D6_STAGING_SETUP.md) subsequently applied the approved index and dev CORS changes. Its applied-state report contains the newer passing readiness checks. The live browser/AI demo remains unexecuted.

| Check | Result |
| --- | --- |
| Connect to `appalert_test` | Passed. |
| Existing private dev bucket safeguards | Passed. |
| Document vector index | Missing. |
| Browser uploads from `http://localhost:8000` | CORS was inspected; this origin is not allowed. |
| Storage headroom against an explicit allocation | Unknown; not treated as a pass. |
| Deployed API/database target, runtime identity and browser session | Not verified by this checker. |

The bucket does not need to become public. CORS controls which browser origin may perform the already-authorized upload; the short-lived signature and private bucket policies still control access. Any localhost allowance should be added as a narrow staging setting after reviewing the template, rather than replacing existing origins or broadening to a wildcard.

Saved evidence: [read-only preflight](benchmarks/FEATURE_07D5_PREFLIGHT.json). This uses the operator's existing AWS identity, not proof of deployed Lambda permissions. No connection strings, account/bucket identifiers, credentials or source data appear in the report. `liveDemoReady` deliberately stays false even if all metadata checks pass: the browser/authenticated runtime checks are separate.

## The proposed demo and budget

One **102-byte** Markdown document:

```md
# Login issue
Version 2.4 login fails offline. Workaround: connect to the internet before signing in.
```

One question: **“login fails offline”**.

The real local parser/splitter was tested against this fixture. It produces one chunk with the heading `Login issue`. Its document/query embedding inputs have a combined conservative bound of **152 tokens** (UTF-8 bytes plus overhead), below the proposed limit.

| Proposed live limit | Value |
| --- | --- |
| Documents / chunks | 1 / 1 |
| Provider attempts | At most 2: one document embedding, one question embedding. |
| Total input token ceiling | 256. |
| Paid retries | 0. |
| LLM answers / judges | 0. |

Saved plan: [offline demo manifest](benchmarks/FEATURE_07D5_STAGING_PLAN.json), including the proposed index definition.

**These are proposed limits, not an enabled live runner.** Before any paid test, the runner must enforce the budget durably across retries/process restarts and route both provider stages through that enforcement. Existing monthly quotas alone are not a per-demo two-call guarantee. A possibly billed failure must stop the run; do not refund an uncertain call and automatically retry it. No model call can be triggered by the commands added in this slice.

The eventual demo should upload through the authenticated UI, extract one chunk, generate the two embeddings within the enforced budget, verify real Atlas retrieval/citations, cancel the document and verify it cannot be retrieved, then verify scoped cleanup. It must leave existing evaluation fixtures and customer records alone. It is not a relevance benchmark or production rollout approval.

## Commands and code

Print the plan offline:

```sh
npm run documents:staging -- --plan
```

An optional `--out /absolute/path/report.json` writes a new report with exclusive creation and restrictive permissions; it will not overwrite an existing file. Workspace npm scripts run from `apps/api`, so absolute output paths avoid ambiguity.

Read-only inspection:

```sh
npm run documents:staging -- --check --out /absolute/path/preflight.json
```

This requires explicit local configuration:

```dotenv
DOCUMENT_STAGING_CHECK_ENABLED=true
DOCUMENT_STAGING_DB_URI=<connection URI explicitly ending in /appalert_test>
DOCUMENT_STAGING_ORIGIN=http://localhost:8000
```

It also uses the existing dedicated dev bucket configuration and optional operator-assigned `AI_EMBEDDING_MAX_DB_BYTES`. Never paste credentials into chat or commit them. There is no fallback to `DB_URI`. The named connection explicitly selects `appalert_test`, disables automatic collection/index creation, and only reads metadata. The S3 path sends GET configuration commands only.

There is no `--run`, `--create-index`, `--deploy`, `--upload` or cleanup mode. An unsuccessful metadata check exits nonzero while saving a safe report. Missing/unknown settings are never permission to modify a service.

Main code: `apps/api/src/evaluation/document-staging.ts`. Tests prove offline operation, fixture extraction, isolated configuration checks, GET-only service inspection and the distinction between a preflight and a successful live demo.

## Remaining review before a live demo

1. Confirm actual Atlas tier, cluster-wide index slots and an explicit storage allocation; the checker does not infer them from a successful connection.
2. Prepare/review creation of `document_chunks_vector_v1` on `appalert_test.knowledge_vectors` using the saved 512-dimensional/filter definition. Do not change the review index or purchase an upgrade automatically.
3. Prepare/review the narrowly scoped staging CORS change for the chosen browser origin.
4. Verify an isolated API deployment/database target and scoped runtime identity. Do not repoint an existing customer-facing Lambda or scheduler to the test database.
5. Prepare the staging session/app ownership and durable per-run budget enforcement. Keep unattended processing and paid calls off until the exact controlled run is approved.
6. Obtain authorization for concrete external changes and the bounded paid run before executing them.

This step finished preparation and identified gaps; it did not silently proceed through those gates. The application UI/backend implementation remains available locally behind its existing default-off flags.

## Validation

**503 backend tests pass**, including five added in this slice. Backend TypeScript and whitespace checks pass. The offline CLI produced the saved manifest. Real read-only MongoDB/S3 metadata inspection produced the saved preflight report. No application code path, package dependency or production configuration was changed.
