# Review audit log

This is an internal operations log. In Atlas Data Explorer or Compass, open the database configured by the API's `DB_URI` and select `auditlogs`. Use a read-only database role. Sort by `{ "createdAt": -1 }` for newest first.

| Investigation | MongoDB filter |
| --- | --- |
| Review collection | `{ "event": { "$regex": "^SCRAPE_" } }` |
| Failed scrapes | `{ "event": "SCRAPE_FAILED" }` |
| Email decisions and attempts | `{ "event": { "$regex": "^NOTIFICATION_" } }` |
| Due or accepted | `{ "event": { "$in": ["NOTIFICATION_DUE", "NOTIFICATION_ACCEPTED"] } }` |
| One scrape and related events | `{ "meta.runId": "<copy the run ID here>" }` |

Use `event` for the outcome and `meta.reason` for failure or skip details. A successful log entry for a due alert does not mean an email was sent. Follow the same `reviewId` and match `meta.attemptId` across send attempts and responses.

## Reading a scrape

Manual and scheduled collection share `apps/api/src/libs/ingestion/persist.ts`. Match the run reference on the start and result. A completed scrape can find zero new reviews. Partial means more pages were available, rows were invalid or processing ran out of time. A start without a result can indicate interruption or a missing log write. Apps skipped before collection have no start event.

### Chrome Web Store

Filter by `{ "meta.store": "ChromeExt", "event": { "$in": ["SCRAPE_PARTIAL", "SCRAPE_FAILED"] } }`. A partial scrape with `meta.reason` set to `MORE_PAGES` means the visible page was processed but full coverage is unknown. Check `meta.received`, `meta.processed`, `meta.created` and `meta.skipped`. Zero new reviews can mean the fetched reviews were already stored.

| Failure reason | What to check |
| --- | --- |
| CHROME_INVALID_ID | Saved extension ID or listing slug |
| CHROME_REDIRECT | Unexpected destination or a second redirect |
| CHROME_HTTP | Upstream status in `meta.httpStatus`, such as 404 or 429 |
| CHROME_TIMEOUT / CHROME_NETWORK | Request time limit or connection failure |
| CHROME_RESPONSE_LIMIT | Response size or decoding failure |
| CHROME_LAYOUT | Page lacks recognizable reviews or an empty-state message |
| CHROME_INVALID_ROWS | Review elements found but none passed validation |

The scheduler continues with other apps after an ingestion error and reports the first failure at the end. Chrome review dates have day precision and are interpreted at midnight UTC.

## Following an email

- A newly collected scheduled review from the last 24 hours is due. Manual imports and older reviews are skipped. Unchanged reviews produce no new alert.
- Due records eligibility. Scheduled alerts claim the pending review before the email request. They run independently of AI and can omit classification fields. Blocked means processing could not proceed at that point. A later worker run may add more events.
- Attempt records the handoff to the email API. Accepted means HTTP 2xx. Rejected means a non-success response. Unknown means no confirmed result, so check the provider before resending. There is no automatic resend or inbox delivery tracking.
- Each attempt has its own ID in MongoDB. The review ID connects events across worker runs. Audit writes are best effort. A logging error emits a safe warning and does not itself retry the email.

## Classification and monthly limits

The scheduler runs every two hours. Set `AI_REVIEW_JOBS_ENABLED`, `AI_CLASSIFICATION_ENABLED` and `AI_CUSTOMER_CLASSIFICATION_ENABLED` to true for subscription-based classification. This requires a positive global USD limit and the existing token budgets. Disable the customer flag to revert to the operator allowlist. Disable classification to stop classification calls while retaining basic email.

| Plan | Eligible apps | Monthly batch attempts across all apps | Reviews per batch | Monthly classification tokens |
| --- | ---: | ---: | ---: | ---: |
| Free | First app | 1 | Up to 5 | 18,000 |
| Pro | First 50 | 20 | Up to 10 | 25,000 |

The two batch settings are `AI_FREE_CLASSIFICATION_BATCHES` and `AI_PRO_CLASSIFICATION_BATCHES`. These are ceilings. A single review can consume an entire attempt. The worker reserves conservative input and output token estimates, then settles reported usage. A failed or cancelled admission can count toward the attempt cap. Global, account and user limits may stop processing earlier. The dollar limit is an application estimate for metered operations, not a provider billing guarantee.

Pending reviews with a content hash are eligible regardless of age, including previously embedded reviews. The worker prioritizes recent imports and checks ownership and subscription again before billing. A content-based job ID prevents repeat work. Uncertain calls are held for reconciliation. There is no automatic bulk run against legacy reviews without a content hash.

Filter `auditlogs` by `reviewId` to see `CLASSIFICATION_QUEUED`, `CLASSIFICATION_SKIPPED`, `CLASSIFICATION_DEFERRED`, `REVIEW_CLASSIFIED` or `REVIEW_CLASSIFICATION_FAILED`. Inspect `meta.reason` for quota and failure codes. The monthly MongoDB counter is `ai_usage` with ID `review-classification:<tenantId>:YYYY-MM` in UTC. There is no catch-up email for historical classification.

## Rollout

The Lambda API writes events directly to MongoDB. No historical backfill. Verify the TTL index on `auditlogs.expiresAt` has expireAfterSeconds set to zero. New scrape and notification events set expiry 30 days ahead. Existing records without that field are unaffected. Event metadata excludes review text, email addresses, API keys and provider response bodies.

For a smoke test, manually refresh reviews and check the scrape result. Compare the next scheduled run with the email filter. Do not enable paid classification solely to test logging.
