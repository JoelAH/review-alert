# Open-source security audit

**Follow-up:** The original high-priority dependency and billing findings below have been remediated locally. See [HIGH_SECURITY_REMEDIATION.md](HIGH_SECURITY_REMEDIATION.md) for verified results and rollout requirements. This document preserves the original audit findings as a baseline.

## Verdict and scope

**Do not treat the current checkout as production-security approved.** No confirmed private credential was identified in the scanned publishable text/history, but dependency advisories and application hardening findings remain. Fix and verify the priority findings before exposing the running application through a new production release. Publishing source and deploying infrastructure are separate actions.

Reviewed the current dirty working tree and locally available Git refs at HEAD `21673d2`. The scan is a source/dependency audit, not a penetration test or proof of absence of vulnerabilities. No production endpoints were probed, credentials tested with providers, customer data read, keys rotated, Git history rewritten or application code changed. The only repository writes for this audit are this report and sanitized dependency evidence.

## Secret exposure results

- Inspected tracked and local text files with patterns for private keys, OpenAI/Google/AWS/GitHub/Slack credentials, authenticated MongoDB URIs, JWTs and sensitive literal/environment assignments. Manually triaged flagged examples/test values.
- Scanned **261 locally available commits / 1,350 unique historical file blobs** across all local refs. No historical `.env`, private-key file or credentials JSON filename was found beyond `.env.example` templates.
- Performed a separate exact-value comparison of current private environment values against **all 1,350 historical file blobs**, including binary blobs. No exact matches were found. This does not detect every unknown, older, encoded or split secret.
- Compared those private values against **89 local browser build artifacts** under `.next/static`; no exact matches. This is local-build evidence, not a scan of the hosted production site.
- `apps/web/.env` contains sensitive database/billing/Firebase Admin configuration. `apps/api/.env` contains sensitive database/email/OpenAI configuration. Both are ignored and untracked. Do not publish them, copy them into examples, attach them to issues, or upload a whole working-directory archive.
- Firebase's `NEXT_PUBLIC_FIREBASE_*` client configuration is intentionally public. It is distinct from the Firebase Admin service-account private key. No sensitive OpenAI/database/billing/Admin value was found under a dangerous `NEXT_PUBLIC_` variable name in the local environments.
- README MongoDB URI and service-account examples are placeholders. Test strings and authentication error-code constants were false positives, not credential leaks.
- Ignored `.serverless` state/templates can resolve environment values during packaging. The current scanned examples were placeholders; do not rely on that for future packages. Two large ZIP files were skipped by the text-pattern scanner; all six ignored deployment ZIPs were inspected for sensitive filenames, with no `.env`/credential/private-key filenames found. Archive contents were not exhaustively scanned for embedded secret values.

A custom local scanner was used; Gitleaks/TruffleHog were not installed or run. No remote refs were fetched. Unfetched/deleted remote branches, forks, GitHub Actions logs/artifacts, releases, provider configuration, database access lists, cloud IAM and externally hosted JavaScript remain outside scope. No private values are reproduced in this report or the dependency evidence.

## Priority findings

### DEP-01 — High priority: known vulnerable dependency graph

`npm audit --omit=dev` reported **54 affected dependency entries: 6 critical, 16 high, 31 moderate, 1 low**. This count includes propagated/transitive findings and does not mean 54 independent exploitable flaws. Optional/benchmark dependencies may not ship in the web or Lambda artifacts; establish actual reachability while updating.

Notable installed packages:

| Package | Lockfile versions | Audit severity |
| --- | --- | --- |
| next | 14.2.35 | critical |
| mongoose | 8.22.1, 8.23.1 | critical |
| mongodb | 6.20.0 | critical |
| request | 2.88.2 | critical |
| form-data | 2.3.3, 2.5.5, 4.0.5 | critical |
| websocket-driver | 0.7.5 | critical |
| axios | 1.15.2 | high |
| sharp | 0.33.5 | high |

Example current primary advisory references: [Next image optimizer](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4), [Next Server Actions DoS](https://github.com/advisories/GHSA-p3m5-59mp-jv5r), [Mongoose countDocuments sanitization](https://github.com/advisories/GHSA-pcrw-h46h-c93h), [MongoDB driver SRV validation](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c). Some advisories require specific operating systems, image handling, attacker-controlled inputs or other configurations. This review does not claim those preconditions were demonstrated in this app.

**Recommendation:** update direct and transitive dependencies in reviewable groups, determine deployed dependency paths, run the baseline/UI/API tests and production build/package checks. Next requires a planned supported-release migration; do not run `npm audit fix --force` blindly. Record justified non-reachable residual findings rather than treating every inherited advisory as an independently exploitable endpoint.

Evidence: `docs/benchmarks/OPEN_SOURCE_DEPENDENCY_AUDIT.json` contains package versions, affected ranges, advisory URLs and proposed fix metadata. It contains no application secrets.

### AUTH-01 — Medium: session creation and cookie policy need hardening

Source: `apps/web/src/app/api/login/route.ts:18–33`.

- The route accepts a valid ID token and creates a five-day session without checking recent `auth_time`. Firebase's recommended session-exchange example requires a recent sign-in. A still-valid older ID token can currently be exchanged for a new session.
- `expiresIn` is correctly expressed in milliseconds for Firebase, but the same value is supplied as cookie `maxAge`, whose unit is seconds. Browser storage lifetime is therefore 1,000 times the intended duration. Firebase still enforces the signed session's actual five-day validity; this does **not** create a 5,000-day authenticated session.
- `HttpOnly` and `Secure` are already set. Explicit `sameSite` and a deliberate cookie path are missing. The login route has no explicit request-origin/CSRF validation or rate limit.

**Recommendation:** require recent authentication, correct cookie lifetime units, explicitly set `sameSite: 'lax'` (or stricter after flow checks) and `path: '/'`, reject unexpected origins, bound session-exchange requests, and handle invalid tokens consistently. Apply a common origin/CSRF policy to cookie-authenticated mutations such as signout, quest/review writes and subscription cancellation. Browser defaults and existing custom-header behavior limit some cross-site paths; a working cross-site attack was not demonstrated here.

Reference: [Firebase session-cookie guidance](https://firebase.google.com/docs/auth/admin/manage-cookies).

### BILL-01 — High conditional risk: signed billing events are not bound to the configured product/environment

Sources: `apps/web/src/app/api/webhooks/lemonsqueezy/route.ts:90–148`, `apps/web/src/lib/utils/planUtils.server.ts:16`, `apps/web/src/lib/db/subscription.ts:16`.

The webhook correctly verifies the raw-body signature before processing. However, it does not validate the expected store, allowed Pro variant or test/live mode before granting access. `subscription_created` writes `status: 'active'` regardless of the event's subscription status. Subsequent events update the user's record by UID without checking the stored subscription ID or event ordering. An unrelated or test subscription event reaching this endpoint under the accepted signing secret can grant/overwrite Pro; an older valid event can overwrite a newer state. Exploitability depends on provider/event/secret configuration; this is **not** evidence that unauthenticated callers can forge signatures.

**Recommendation:** schema-validate verified payloads, bind them to configured store/variant/environment and canonical subscription/user association, preserve real provider status, and apply deduplication/stale-event protection. Test signed wrong-product, test-mode, mismatched-subscription and out-of-order events. See [provider webhook guidance](https://docs.lemonsqueezy.com/guides/developer-guide/webhooks).

### TENANT-01 — Medium: review-to-quest linkage lacks target ownership verification

Source: `apps/web/src/app/api/reviews/route.ts:493–508`.

The review update is correctly scoped to the authenticated user's review. A supplied `questId` is only validated as an ObjectId; there is no matching query requiring the quest to exist and belong to that user before storing the reference. This permits dangling or cross-owner references if such an ID is supplied. No cross-tenant content read was demonstrated; current review routes do not populate the target quest here.

**Recommendation:** require `QuestModel` existence/ownership before linking, return a uniform not-found response for invalid targets, and add cross-owner/nonexistent-quest regression tests. Keep unlinking supported.

### ABUSE-01 — Medium: limits are inconsistent and process-local

Sources: `apps/web/src/lib/middleware/rateLimit.ts:8`, `apps/web/src/app/api/gamification/award-xp/route.ts:20`, login/checkout/quest mutation routes.

Existing web limiters use in-memory maps; they reset on cold start and do not coordinate across instances. Login, checkout and several quest mutation paths have no equivalent application limit. This is particularly relevant for a public SaaS and paid downstream calls, even though the newer AI services already implement durable quotas. No load test or production exhaustion was attempted.

**Recommendation:** reuse MongoDB for atomic bounded counters where needed, with TTL cleanup and tenant/user keys; add platform-level request limits where the existing host supports them. No Redis or new paid service is required by this recommendation.

### XP-01 — Medium design issue / functional caveat: browser-selected reward events

Sources: `apps/web/src/app/api/gamification/award-xp/route.ts:91–151`, `apps/web/src/lib/services/gamificationPersistence.ts:179`, `apps/web/src/app/api/quests/[questId]/route.ts:163–181`.

The direct XP route accepts a client-selected allowed action and claimed streak metadata without verifying the corresponding business event or an idempotency key. However, it currently passes the MongoDB `_id` to a service that looks up Firebase `uid`, so the normal path is likely broken rather than a verified working self-award exploit. Do not fix the identifier in isolation and inadvertently enable arbitrary reward requests. Quest state changes also award completion XP without a durable one-award-per-milestone ledger.

**Recommendation:** award rewards from authorized backend business transitions, derive streaks from stored history, and deduplicate eligible events. Test invalid event claims and repeated state transitions. XP is not treated as a subscription authorization boundary in the reviewed code.

### LOG-01 — Low/medium: raw error logging and overbroad historical security claims

Several older web routes log whole provider/database error objects, including login, checkout and billing webhook failures. Such objects can include request details or operational identifiers; actual log contents and provider access controls were not inspected. The newer AI routes use safer metadata-only errors.

`apps/web/SECURITY_FIXES_SUMMARY.md` claims all API routes have rate limits and that timing attacks are prevented. Those claims are not established by current source. A uniform message does not make successful and failed session verification constant-time.

**Recommendation:** apply safe structured error logging to older web paths and update that document to describe actual controls and limits. Do not place raw environment values, headers, request bodies or provider objects into public issue reports.

## Positive controls observed

- Main review and quest reads/writes commonly include authenticated ownership predicates; quest creation verifies source review ownership.
- Firebase session verification checks revocation in the reviewed protected routes and Lambda authenticator.
- Webhook signature verification happens before JSON processing, with constant-time digest comparison.
- New document/search/assistant proxies enforce request origin, owner gates, narrow route allowlists, input bounds and upstream HTTPS constraints. Backend ownership and usage checks supplement UI visibility.
- Server-side private configuration is not intentionally exposed through `NEXT_PUBLIC_` variables.
- New demo/design routes have development-only opt-in guards; AI features remain opt-in.
- React escapes review text; the detected structured-data insertion escapes `<`. The textarea entity decoder is not an observed live-DOM HTML injection sink.

These observations are not exhaustive certification of every route, parser, tool or cloud policy.

## Open-source publication checklist

1. Fix/triage DEP-01 and the source findings above; record compatibility and negative authorization tests.
2. Add a maintained secret scanner in CI and a local pre-commit/pre-push check. Gitleaks or equivalent should scan full history before publication; enable host secret scanning/push protection where available. Do not upload the local `.env` files to a scanner service.
3. Keep `.env`, Firebase Admin keys, `.serverless`, `.next`, packaging archives, local logs and credentials out of source archives/releases as well as Git commits. Check the actual release artifact, not only `.gitignore`.
4. If a real leaked secret is subsequently confirmed, revoke/rotate it first and update deployment settings; coordinate history cleanup afterwards. The current findings do not justify claiming a confirmed historical leak or performing a destructive history rewrite.
5. Review operational identifiers in docs/benchmarks (resource names, account IDs, owner UID/email references) for privacy. These are not authentication secrets, but need not be public. Screenshot fixtures in this audit's UI work are labelled synthetic.
6. Add a real `SECURITY.md` with a private reporting contact. No root policy was found; the old fixes summary is not a disclosure policy.
7. Choose/add the intended LICENSE. The web README mentions MIT, but no tracked LICENSE file was found. This audit does not grant a license on the owner's behalf.
8. Inspect repository-host Actions/release artifacts, prior public copies, deployed client bundles, Firebase rules, MongoDB network access, bucket/IAM policy and cloud logs using authorized account access before claiming complete readiness.

## Validation limits

No packages were upgraded or installed and no business logic changed. Existing tests were not rerun for this read-only source review, and no paid AI evaluation was performed. npm's nonzero audit exit reflects advisories, not a successful security fix. No automatic production rollout, key rotation, infrastructure change or publication occurred.
