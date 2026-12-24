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
- Due records eligibility. Classification and the account allowlist still gate sending. Blocked means processing could not proceed at that point. A later worker run may add more events.
- Attempt records the handoff to the email API. Accepted means HTTP 2xx. Rejected means a non-success response. Unknown means no confirmed result, so check the provider before resending. There is no automatic resend or inbox delivery tracking.
- Each attempt has its own ID in MongoDB. The review ID connects events across worker runs. Audit writes are best effort. A logging error emits a safe warning and does not itself retry the email.

## Rollout

The Lambda API writes events directly to MongoDB. No historical backfill. Verify the TTL index on `auditlogs.expiresAt` has expireAfterSeconds set to zero. New scrape and notification events set expiry 30 days ahead. Existing records without that field are unaffected. Event metadata excludes review text, email addresses, API keys and provider response bodies.

For a smoke test, manually refresh reviews and check the scrape result. Compare the next scheduled run with the email filter. Do not enable paid classification solely to test logging.
