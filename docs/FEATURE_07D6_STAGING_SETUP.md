# Feature 07D6 — Review the missing staging configuration

**Approved application update (2026-11-11):** The owner approved proceeding and confirmed Free/M0. The document collection/index was created only in `appalert_test`, the existing dev bucket's localhost allowance was applied, and all five read-only readiness checks now pass. The index is READY. No AI calls, application deployment or hosting upgrade. [Applied-state evidence](benchmarks/FEATURE_07D6_APPLIED.json). The sections below retain the preparation details; the live demo itself has not run.

## Prepared changes

The initial read-only check in 07D5 found that the document index was missing and localhost uploads were not allowed. The original preparation made no external changes. The subsequent approved application is recorded above and below.

| Proposed change | Exact scope |
| --- | --- |
| Document index | `appalert_test.knowledge_vectors`, index `document_chunks_vector_v1`, 512 dimensions, cosine similarity, tenant/app/profile/document filters. |
| Browser upload allowance | Optional `http://localhost:8000` in the existing dedicated dev bucket's CORS configuration. Existing allowed origin stays present. |

Saved [setup plan](benchmarks/FEATURE_07D6_SETUP_PLAN.json) and [AWS validation result](benchmarks/FEATURE_07D6_VALIDATION.json).

## Why these are needed

The vector index lets MongoDB search the embeddings prepared by the backend. The localhost CORS setting lets a browser running the local dashboard send an already signed upload to the private bucket.

CORS does not make the bucket public or give someone upload permission. Uploads still require the short-lived signature, bound checksum, expected owner and create-only headers. File transfer remains HTTPS even when the local page uses `http://localhost:8000`.

## Optional dev-only CORS setting

`apps/api/infra/document-storage.yml` now includes:

```yaml
EnableLocalhostUploads:
  Type: String
  Default: 'false'
  AllowedValues: ['false', 'true']
```

A condition requires both `Stage=dev` and this explicit opt-in before adding the exact localhost origin. On another stage, localhost is excluded even if someone sets the parameter true. Public-access blocks, encryption, bucket ownership, retention, lifecycle, methods/headers and IAM permissions remain as before. The template still defines the same three resources.

Before any approved application, prepare and inspect a CloudFormation change set for the existing dev storage stack. Retain the current `Stage` and `AllowedOrigin` values and set only `EnableLocalhostUploads=true`. Stop if the change set includes replacement or unexpected resource/permission changes. No change set was created in this step.

The conditional array uses AWS's documented [CloudFormation condition functions](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/intrinsic-function-reference-conditions.html). AWS ValidateTemplate passed; its IAM capability acknowledgement comes from the existing managed policy, not a newly added permission. Validation is not a deployment or proof of a future change-set diff.

## Guarded index setup command

`apps/api/src/evaluation/document-staging-setup.ts` is separate from the read-only checker. Print its proposal without credentials/network:

```sh
npm run documents:staging-setup -- --plan
```

After explicit approval and capacity verification, its write mode is:

```sh
npm run documents:staging-setup -- --apply-index --out /absolute/path/new-index-report.json
```

It requires these explicit local settings in addition to the isolated staging connection/bucket configuration:

```dotenv
DOCUMENT_STAGING_INDEX_APPROVED=true
DOCUMENT_STAGING_CAPACITY_REVIEWED=true
AI_EMBEDDING_MAX_DB_BYTES=<reviewed positive byte allocation>
```

Both approval flags default false in example/test configuration. They are not evidence of the Atlas tier or actual available capacity: the operator must first verify tier, cluster-wide index slots, allocation and performance constraints. The command does not buy upgrades or add a paid hosting service. MongoDB supports index management through the [Node driver index API](https://www.mongodb.com/docs/drivers/node/current/indexes/), which is already used by the review evaluation code.

The guarded operation:

1. Requires a URI explicitly selecting `appalert_test`, with the named connection also pinned to it. There is no `DB_URI` fallback.
2. Checks ordinary database storage against 70% of the reviewed allocation with a small reserve. Search index storage/performance and other databases still need cluster-wide review; `dbStats` is not a capacity lock or complete Atlas tier measurement.
3. Creates the fixed empty `knowledge_vectors` collection only if absent.
4. Leaves a matching existing index alone, whether READY or still building.
5. Refuses a mismatched index or an unreviewed nonempty collection when the index is missing. It never drops/replaces an index or changes the review index.
6. Requests only the fixed document index and records submission. It does not assume creation acknowledgement means READY or data searchable.

Output files are exclusive-created with permissions 0600 before connecting. Reports contain safe state/attempt indicators, not connection details. Driver retries are disabled. If a create response is lost, inspect the existing state with the read-only checker before retrying; there is no automatic rollback or destructive cleanup.

## Approval and remaining gates

External changes were held until the owner approved proceeding and confirmed Free/M0. A read-only inventory covered both application databases and eleven collections before the change: 1,921,008 bytes of application data/ordinary indexes and one existing Search index. Current MongoDB documentation permits three combined Search/vector indexes on Free clusters. [Search limits](https://www.mongodb.com/docs/search/deployment/feature-compatibility/), [Free storage limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/).

The setup used a conservative 16-MiB process-local staging allocation, leaving the application's ignored configuration unchanged. It created the empty collection and fixed document index, then verified READY with the expected definition. It did not upload/seed data, change the review index or upgrade the tier. The 07D5 report is a pre-change snapshot; the applied-state report contains the passing checks after this update.

CloudFormation's change set directly modified only `DocumentBucket.CorsConfiguration`, but also listed dynamic dependent-policy re-evaluations through `DocumentBucket.Arn`. Before execution, the deployed/current template comparison proved both policy resources identical and all non-CORS bucket properties unchanged. The change set had zero replacements/additions/removals. Execution finished UPDATE_COMPLETE, existing bucket/policy outputs stayed identical, and private safeguards plus exact localhost CORS were checked again. These dependent entries added no permissions.

Applying these two changes alone will not run the demo. Isolated API deployment/identity, staging app/session ownership and durable two-call/256-token enforcement still need preparation and verification before any paid execution. Existing customer-facing functions, data and flags must not be repointed or enabled as a shortcut.

Rollback for an approved localhost change: set its parameter false through the reviewed stack. Index removal is a separate reviewed action after checking its exact namespace/use; this command intentionally has no drop mode. Keep feature flags off until the intended test is ready.

## Verification

**512 backend tests passed** during implementation, including nine new guard/template tests. Backend TypeScript and whitespace checks passed. Real AWS ValidateTemplate passed during preparation. The approved follow-up changed external setup only; no application code/dependencies changed, so tests were not redundantly rerun. Five live metadata readiness checks now pass. No ignored local configuration or application feature flags changed.
