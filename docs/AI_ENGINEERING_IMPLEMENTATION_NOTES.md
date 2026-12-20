# AppReviewQuest — implementation notes

Updated 2026-12-01. Work continues against the feature roadmap in `IMPLEMENTATION_PLAN.md`. This document records what is implemented and verified; it is not a claim that the entire roadmap is complete.

## Feature status

| Feature | Current status |
|---|---|
| Review ingestion/classification, embeddings, review semantic search, basic LangSmith evaluation/history | Existing implementation retained; regression suite passes |
| Private document uploads, extraction, embeddings and semantic retrieval code | Implemented; actual synthetic upload/extraction previously verified |
| Two-attempt document embedding/search demo | Budget/runtime guard exists; paid live embedding/retrieval demonstration remains pending |
| Ask Your Reviews | Initial single-question assistant implemented: asynchronous runs, combined retrieval, exact statistics, structured cited findings and dashboard interface |
| Secure investigator tools | Eight real LangChain read/draft tools implemented and tested; not yet connected to an autonomous graph |
| LangGraph investigation, durable approval and approved task creation | Not implemented yet |
| Scheduled emerging-issue investigation | Not implemented yet; existing review collection schedule remains |
| Expanded adversarial/quality/performance evaluation | Initial deterministic cases added; human-reviewed grounding, live retrieval and end-to-end workflow benchmarks remain |

## Ask Your Reviews: what it does

The owner selects an app, enters a question, optionally filters review version/dates and chooses either a cited investigation or statistics only.

An investigation:

1. Verifies ownership and persists a bounded, idempotent request in MongoDB.
2. Returns HTTP 202 immediately; a dedicated Lambda performs the heavy work.
3. Counts matching stored reviews with a fixed MongoDB aggregation.
4. Finds up to six relevant reviews and four document chunks using the existing authorized retrievers and one shared query embedding.
5. Makes at most one structured LangChain answer call if evidence exists.
6. Validates citations and rechecks evidence and authorization before publishing.
7. Lets the browser poll with bounded backoff and display claims, linked inline evidence and exact counts separately.

Statistics-only mode skips retrieval and language models entirely. When no eligible evidence exists, investigation abstains without a model call. Review filters default to the last thirty days and permit at most a 366-day window. Product documentation is not constrained by the review date window, which the UI states explicitly.

This MVP handles independent questions, not durable conversational follow-ups. It is not yet an autonomous agent, a LangGraph workflow, or a task-writing system.

### Architecture

```mermaid
flowchart LR
  U[Dashboard: Ask your reviews] --> N[Thin Next.js proxy]
  N --> A[Authenticated assistant API Lambda]
  A --> Q[(MongoDB assistant_runs / tenant slot)]
  A -->|Async invocation, fixed target| W[Assistant worker Lambda]
  W --> S[Exact statistics aggregation]
  W --> R[Existing review/document retrieval]
  R --> V[(Atlas Vector Search)]
  W --> L[LangChain structured answer]
  L --> O[Metadata-only tracing and usage history]
  W --> Q
  N -->|Owned run polling| Q
```

The polling arrow is conceptual: Next reads through the authenticated API, not through a direct MongoDB connection. There is no Redis, PostgreSQL, Pinecone, SQS or new always-on worker.

AWS asynchronous invocation can deliver duplicate events. The durable run claim, rather than delivery assumptions, prevents repeating model work. The SDK API and retry behavior were checked against the [official InvokeCommand documentation](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/lambda/command/InvokeCommand/). Worker async retries are configured to zero and SDK invocation attempts to one. The API role can invoke only this worker.

### Code worth understanding

`apps/api/src/libs/assistant/statistics.ts` starts the aggregation with authenticated tenant/app filters:

```ts
{ $match: {
  user: tenantId,
  appId: { $in: authorizedAppIds },
  date: { $gte: dateFrom, $lte: dateTo },
  // Optional validated rating, category and version filters.
} }
```

Counts describe the stored corpus under those filters. A vector search's best matches are never used as a population count.

`apps/api/src/libs/assistant/answer.ts` uses the existing provider through LangChain:

```ts
llm.withStructuredOutput(GroundedAnswer, {
  name: 'grounded_answer',
  method: 'jsonSchema',
  strict: true,
  includeRaw: true,
});
```

The output is a bounded list of claims and known evidence IDs. Unknown/duplicate references, unsupported empty answers, extra action fields and obvious sampled numeric-count claims are rejected. Valid citation IDs **do not prove semantic support**; that still needs evaluation and human review.

Retrieved text is treated as untrusted. The answer model has no tool or write capability. Source text and the question are redacted before the model call, automatic raw tracing stays off, and the existing metadata-only observation boundary now recognizes `assistant.answer`. Redaction is defense in depth, not a guarantee that every type of personal data is detected.

`apps/api/src/libs/assistant/runs.ts` conditionally changes only a queued run to running. An event replay cannot reclaim running, failed or completed work. A run that may have spent credits never automatically restarts. Explicit fresh runs require a new request ID, and the interface asks before discarding the old run identity.

One active run per tenant and ten admitted new runs per tenant/minute are enforced in a single MongoDB slot document. Existing global/tenant/user monthly usage reservations and storage headroom checks still apply. Same request ID plus changed content returns conflict. The browser preserves the request ID after an uncertain network response.

### Current limits and recovery

- At most one query-embedding call and one answer call per investigation; caches can reduce this.
- Answer input is conservatively bounded at 24,000 bytes plus overhead; answer output is limited to 1,200 tokens. The byte admission bound is not a provider invoice token count.
- Up to ten evidence excerpts, 2,000 characters each, with an aggregate retrieval text cap of 12,000 UTF-8 bytes.
- A worker has a 120-second Lambda timeout and a bounded execution deadline. Running work is never reclaimed for a paid retry.
- Dispatch is asynchronous; a missed dispatch can fail visibly. The existing scheduler can reconcile a still-fresh queued run, but its coarse schedule is **not** a fast retry queue. A dedicated dead-letter/dispatch-recovery strategy remains an operations improvement.
- Content expires from reads after seven days and is scrubbed on scheduled maintenance; metadata tombstones expire after ninety days. Maintenance timing follows the existing scheduler, not a hard real-time deletion guarantee.
- Document cancellation revokes dependent running/completed answers and removes saved result/question content. Run publication is fenced by status; later reads also rehydrate current sources before returning answers.
- Source edits/removal can make a completed run unavailable. The user must explicitly start a fresh investigation.

No guarantee of exact grounding, complete ingestion, statistical significance or model availability is inferred from these controls.

## Secure investigator tools: what exists

`apps/api/src/libs/assistant/tools.ts` creates real LangChain structured tools:

| Tool | Capability |
|---|---|
| `searchReviews` | Existing scoped review search |
| `searchKnowledgeBase` | Existing scoped document search |
| `getReviewStatistics` | Exact stored counts for the last thirty days |
| `getReviewTrends` | Daily database counts; no significance claim |
| `getExistingTasks` | Up to twenty owner tasks linked to up to one thousand authorized reviews; explicitly incomplete |
| `getAppReleaseHistory` | Returns unavailable; uploaded release notes can be searched instead |
| `draftDevelopmentTask` | Validated/redacted proposal text only; no task created |
| `draftReviewResponse` | Ownership-checked reply draft only; nothing published |

The trusted actor and applications are closed over by the factory, never accepted from model arguments:

```ts
feedbackInvestigatorTools(verifiedActorUid, authorizedAppIds, deadlineAt);
```

Schemas reject tenant overrides and Mongo operators. Each invocation reauthorizes, shares a maximum of eight calls per factory instance, and writes metadata-only admission audit records. This is an in-execution call cap, not yet a durable graph-wide budget. Raw automatic tracing is refused. Read results and draft text are redacted. There is no arbitrary HTTP, shell, raw database or approved-task creation tool.

The existing quests schema links tasks through reviews; it does not provide an app relationship for unassigned manual tasks. Those tasks are not silently assigned to an app. Moving authoritative quest creation and preserving XP/idempotency behavior remains a later refactoring step.

## Files

- Backend assistant: `apps/api/src/libs/assistant/{contract,access,statistics,retrieval,answer,service,runs}.ts`.
- Tool capability/audit layer: `apps/api/src/libs/assistant/{tools,tool-audit}.ts`.
- Deletion revocation: `apps/api/src/libs/assistant/revocation.ts` and the existing document cancellation service.
- API and worker: `apps/api/src/functions/{assistant,assistantWorker}`.
- Infrastructure definition: `apps/api/serverless.ts`; two additional functions and a narrow invoke role, not deployed.
- Frontend: `apps/web/src/components/dashboard/AskReviews.tsx`, `/dashboard/assistant`, `/api/assistant/[[...segments]]`, and `apps/web/src/lib/assistant/contract.ts`.
- Safe telemetry extension: existing `libs/ai/{observability,run-history}.ts` and `models/ai-run.ts`.
- Evaluation: `apps/api/src/evaluation/assistant-contract-eval.ts`.

## Verification completed

- Complete API suite: **610 passing tests, 60 suites**.
- Focused assistant/document UI, proxy and regression checks: **35 passing tests, 7 suites**.
- API TypeScript and production-web-source TypeScript pass. The historical full-web legacy test typing issue is not claimed fixed.
- Offline output/security contract evaluation: **20/20**, zero provider calls. Run `npm run eval:assistant`.
- Real read-only Atlas smoke test: verified the existing synthetic app, ran the actual statistics aggregation, correctly returned zero matching reviews, made no data writes/model calls. Evidence: `benchmarks/FEATURE_08_STATISTICS_SMOKE.json`.
- Serverless packaging succeeds with **six Node.js 22 Lambdas** and a fixed-target invoke permission. Placeholder configuration was used for packaging; no deployment occurred.
- UI follows existing MUI/Lato dashboard conventions. Mechanical design checks found no deterministic issues. The new authenticated assistant screen has component/proxy tests, not a live desktop/mobile visual acceptance run.

Unit tests and the offline evaluation mock provider/network boundaries. They do not establish real answer quality, durable live Lambda behavior, Atlas retrieval recall, approved-task idempotency or workflow success. No OpenAI calls or paid judges were used for this work.

## Enablement and rollback

`AI_ASSISTANT_ENABLED=false` remains the example/test default. No actual `.env`, production data or infrastructure was changed. Owner allowlists, existing monthly/storage quotas, model credentials and retrieval flags must be configured before rollout. Document inclusion also requires document-search enablement; users can opt out of documents. Raw LangChain/LangSmith tracing must remain false; metadata export uses the existing explicit controls.

The worker and API require a reviewed deployment before their new routes are available. No hosting/service free allowance is assumed or newly purchased. Reusing MongoDB/Lambda avoids another hosted queue, but function requests and AI inference still depend on the account's actual billing and usage.

Rollback: disable the assistant flag, leave existing review/document features running, and retain run/usage tombstones. Do not reset counters or delete canonical reviews/documents to undo this feature.

## Remaining work, without reopening settled decisions

1. Finish the capped real document embedding/search demonstration under the durable two-attempt guard. The earlier authenticated session and temporary local processes may have expired; no authentication bypass is justified.
2. Extend the assistant with bounded follow-up conversation state and live grounding/retrieval evaluation.
3. Add LangGraph routing, MongoDB checkpoint persistence, human approval interrupts and safe resume.
4. Extract existing quest/XP business logic into one authoritative backend service; add deterministic approved-action idempotency and preserve current contracts.
5. Add scheduled issue detection, watermarks, duplicate prevention and safe notification intent handling.
6. Complete end-to-end security, migration/rollback, retention, cost and operational benchmarks.

The user's latest direction is to continue autonomously within the agreed constraints, report progress, and document the results. Ordinary implementation choices no longer need another confirmation round; production changes, missing authentication and the previously agreed spending bounds remain real constraints.
