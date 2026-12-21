# Review audit log

Open **Dashboard → Manage → Audit log**. Filter by app and activity, or select a review reference to follow its email history. Refresh to see new events. Times are UTC.

## Reading a scrape

Manual and scheduled collection share `apps/api/src/libs/ingestion/persist.ts`. Match the run reference on the start and result. A completed scrape can find zero new reviews. Partial means more pages were available, rows were invalid or processing ran out of time. A start without a result can indicate interruption or a missing log write. Apps skipped before collection have no start event.

## Following an email

- A newly collected scheduled review from the last 24 hours is due. Manual imports and older reviews are skipped. Unchanged reviews produce no new alert.
- Due records eligibility. Classification and the account allowlist still gate sending. Blocked means processing could not proceed at that point. A later worker run may add more events.
- Attempt records the handoff to the email API. Accepted means HTTP 2xx. Rejected means a non-success response. Unknown means no confirmed result, so check the provider before resending. There is no automatic resend or inbox delivery tracking.
- Each attempt has its own ID in MongoDB. The review ID connects events across worker runs. Audit writes are best effort. A logging error emits a safe warning and does not itself retry the email.

## Rollout

Deploy both the API and web dashboard. No historical backfill. Verify the TTL index on `auditlogs.expiresAt` has expireAfterSeconds set to zero. New scrape and notification events set expiry 30 days ahead. Existing records without that field are unaffected. Only the signed-in owner's currently registered apps are queried. Event metadata excludes review text, email addresses, API keys and provider response bodies.

For a smoke test, manually refresh reviews and check the scrape result. Compare the next scheduled run with the email filter. Do not enable paid classification solely to test logging.
