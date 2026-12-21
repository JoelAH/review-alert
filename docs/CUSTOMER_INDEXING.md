# Automatic customer review indexing

Automatic indexing is off by default in source. The existing two-hour review scheduler handles the work. There is no new queue, database or hosted service. Uploaded documents retain their existing pipeline.

## What happens on a scheduled run

1. Collection saves reviews and marks new or changed text for processing. Manual imports also leave this marker.
2. The worker checks MongoDB ownership, the first 50 app IDs in dashboard order and the current subscription. Free accounts receive no automatic paid indexing. Active subscriptions, Pro overrides and cancelled subscriptions before their paid-through date qualify.
3. Existing jobs drain first. The worker takes up to 32 pending reviews per app. When idle it reads one page of up to 32 historical reviews, newest first, using the existing leased cursor. A completed cursor is skipped. Content hashes and the embedding profile identify reusable vectors.
4. Before paid work the worker checks eligibility again. It reserves a conservative token estimate against a single monthly account allowance across apps, then the shared global, tenant and user budgets. MongoDB conditional updates enforce each limit under concurrency. Settlement refunds unused estimates. An ambiguous provider outcome retains its reservation and is held for reconciliation.
5. Exhausted accounts pause. Monthly buckets rotate in UTC. A batch can be deferred when its upper bound exceeds the remaining allowance. A downgrade stops new automatic embedding calls and retains existing vectors. This policy does not revoke existing agent grants or change search permissions.
6. On removal, app ownership checks block retrieval. Each scheduled cleanup checks up to ten removed app groups against existing user records and deletes only the matching review vectors. It skips missing accounts. Source reviews, documents, usage history and the existing lifetime capacity counters remain intact.

## Deployment settings

In apps/api/.env set the following switches for a controlled rollout after choosing budgets. No customer IDs are required.

```dotenv
AI_CUSTOMER_INDEXING_ENABLED=true
AI_PRO_INDEX_MONTHLY_TOKENS=100000
AI_REVIEW_JOBS_ENABLED=true
AI_EMBEDDINGS_ENABLED=true
```

Configure OPENAI_API_KEY, AI_EMBEDDING_MAX_DB_BYTES, AI_MONTHLY_GLOBAL_TOKEN_LIMIT, AI_MONTHLY_TENANT_TOKEN_LIMIT, AI_MONTHLY_USER_TOKEN_LIMIT and AI_MONTHLY_GLOBAL_USD_LIMIT. Automatic indexing fails closed when any are missing. AI_MONTHLY_REQUEST_LIMIT defaults to 1000. The USD limit uses estimated model costs across shared AI operations. Keep a provider spending limit too. Check available Atlas storage and vector index readiness before rollout. Existing safeguards stop historical work at 70% of the configured database allocation and new embedding work at 80%. The pilot also has lifetime ceilings of 10,000 jobs and 5,000 evidence slots across accounts.

Use the existing deployment stage, keep MCP_PACKAGE=true for the MCP Lambda and supply Firebase credentials to the deployment environment. The job switch also routes classification through the existing worker. Review owner-only classification settings when enabling it. Connecting an agent alone never starts indexing.

AI_OWNER_UIDS still identifies the separate owner pilot. Those accounts retain the prior worker policy and shared budgets, outside the customer plan allowance. Keep ordinary subscribers out of this list. Automatic mode ignores MCP_INDEX_APPS. Turning off AI_CUSTOMER_INDEXING_ENABLED restores the manual pilot policy, including any configured pairs. Clear unwanted pairs before rollback. To pause all review embeddings turn off AI_EMBEDDINGS_ENABLED.

## Low-cost rollout settings

The existing review-alert-api-dev stack uses a lower allowance than the source default. Keep these settings in the ignored API environment for subsequent deployments.

| Setting | Value |
| --- | --- |
| AI_PRO_INDEX_MONTHLY_TOKENS | 50000 |
| AI_MONTHLY_TENANT_TOKEN_LIMIT | 75000 |
| AI_MONTHLY_USER_TOKEN_LIMIT | 75000 |
| AI_MONTHLY_GLOBAL_TOKEN_LIMIT | 250000 |
| AI_MONTHLY_REQUEST_LIMIT | 200 |
| AI_MONTHLY_GLOBAL_USD_LIMIT | 0.01 |
| AI_EMBEDDING_MAX_DB_BYTES | 67108864 |

The limits apply together. The request limit counts reservation attempts, including some cancelled attempts. The spending check uses the application ledger and estimated costs. AWS, Atlas and calls outside the ledger are billed separately. The storage threshold uses database data and index sizes, without measuring other databases on the cluster. Keep AI_SEMANTIC_SEARCH_ENABLED off until the review vector index is ready.

## Verification

Run npm run test:api -- --silent and the API TypeScript check. Offline tests cover subscription transitions during processing, shared plan quotas under contention, refunds, app scope and removed-app cleanup. The AWS package check builds all seven functions with MCP_PACKAGE=true. Live Atlas concurrency, cleanup and billed embedding requests were not run.
