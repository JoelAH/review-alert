# High-priority security remediation

## Result

The original dependency and billing findings in `OPEN_SOURCE_SECURITY_AUDIT.md` are fixed in the local checkout. **Both production-only and complete dependency audits report zero high and zero critical entries.** Moderate advisories remain: 16 production entries, 54 complete-graph entries. Counts include propagated dependency findings, not independent proven exploits.

This is not a production deployment or an exhaustive security certification. The original medium-priority session-cookie/CSRF, review-to-quest ownership, abuse-control and reward findings remain separate work.

## Dependency changes

| Area | Updated version / treatment |
| --- | --- |
| Next.js | 15.5.31, with eslint-config-next aligned |
| React / React DOM | 19.3.1; React 19 types |
| MUI Next integration | 5.18.0, using `v15-appRouter` |
| Mongoose / MongoDB driver | Mongoose 9.13.6, patched 7.x driver |
| Firebase browser SDK | 12.19.0, preserving Node 22 compatibility |
| Firebase Admin | 13.10.0, preserving the existing authentication API |
| Axios | 1.22.0 |
| Sharp | 0.35.6 |
| PostCSS | 8.5.35 override for Next's pinned transitive dependency |
| gRPC | Patched compatible 1.x override for Firebase's older transport range |
| Serverless Offline | 13.10.2, compatible with existing Serverless v3 |
| Archive/Git tooling | Patched tar/adm-zip and private compatibility workspaces described below |

A plain install initially retained stale nested dependency copies. Targeted updates refreshed those copies; final lockfile evidence is authoritative. No `npm audit fix --force` was used.

The obsolete Apple scraper depended on unmaintained `request`. It was removed. `apps/api/src/libs/ingestion/apple-reviews.ts` reads the same public US Apple review RSS endpoint, with a fixed host, numeric identifiers, bounded pagination, timeouts, response-size bounds and redirects disabled. It preserves source review IDs, text, dates, ratings, versions and trusted source links. Tests mock the HTTP boundary; no live app-store scrape was performed during remediation.

### Keeping Serverless v3 without its vulnerable tooling dependencies

Serverless v4 was not introduced. Two **private, unpublished** workspace adapters preserve the small APIs used by the legacy CLI while delegating to maintained implementations:

- `packages/decompress-compat`: legacy callable CommonJS extraction API → `@xhmikosr/decompress@11.1.4`. Its local 4.2.2 adapter version is not an upstream release claim.
- `packages/simple-git-compat`: legacy callable CommonJS Git API → upstream `simple-git@4.3.0` through an npm alias. Its local 4.3.1 version identifies the adapter, not an upstream release. A scoped dashboard-plugin override selects it without overriding npm's direct workspace links.

The adapters do not reimplement archive parsing, Git commands or security checks. The actual extraction/Git engines are patched upstream libraries; this is not an audit suppression. Root overrides also select tar 8.1.10 and adm-zip 0.6.1. These Node 22 compatible replacements were checked using real ZIP, tar.gz, strip and in-memory extraction, a local Git query, and a full Serverless packaging run. Re-run the compatibility checks after updating these overrides.

### Required compatibility adjustments

- Next request cookies/headers and dynamic route parameters now use asynchronous APIs.
- React 19 JSX namespaces/ref initial values are explicit.
- Mongoose save middleware uses the current callback-free signature. A real Mongoose save-hook test mocks only the final database insert.
- Document-processing filters preserve literal state types for stricter Mongoose query typing; authorization and lease predicates are retained.
- `apps/web/tsconfig.build.json` type-checks shipping source and generated route types. It excludes historical tests from the production compilation; no `ignoreBuildErrors` bypass was added. Runtime tests still execute independently. The newer ESLint rule for require-import style is disabled consistently with the project's existing CommonJS test/tooling convention.

## Billing webhook safeguards

Sources: `apps/web/src/lib/billing/subscription-event.ts`, `apply-subscription-event.ts`, and `app/api/webhooks/lemonsqueezy/route.ts`.

1. Bound raw bodies to 128 KiB and verify the provider's signature over the exact bytes before processing JSON.
2. Validate payload types, UID, numeric provider identifiers, real subscription status and required provider timestamps.
3. Require the configured store and Pro variant. Require the configured test/live mode; contradictory metadata is rejected.
4. Preserve the real provider status: a created but unpaid subscription is not forced active.
5. Bind updates to the stored subscription/customer. A different subscription cannot replace an active subscription. A new created subscription can replace an expired association for the same customer.
6. Store a provider timestamp and deterministic status precedence. Older/duplicate events cannot overwrite newer state; a same-version active replay cannot reopen an expired subscription.
7. Use atomic compare-and-set updates and bounded retries after concurrent deliveries. New rows use a deterministic MongoDB `_id` to prevent duplicate first-delivery rows; the built-in `_id` unique index enforces this without relying on a new unique-index migration.
8. Retain `proOverride`; webhook fields cannot write or unset it. Clear obsolete optional renewal/cancellation fields explicitly when provider state changes.
9. Return a retryable failure for database problems and association conflicts, and log only a safe operation code.

For existing subscription records without a provider watermark, the existing last-write timestamp is used conservatively. Unknown updates do not establish a new association before a creation event. Existing historical duplicate rows or mismatched customer associations require reconciliation; the patch does not silently merge customer data or run a production migration. This preserves tenant boundaries and may require support intervention for an existing inconsistent billing record.

## Verification

All checks used Node 22.23.4. No paid AI calls, real billing requests, production database writes, deployments, key rotations or infrastructure changes were performed.

- **617 API tests passed in 62 suites.** Includes ingestion transport fixtures and a real Mongoose save middleware test with a mocked network insert.
- **219 web regression tests passed in 19 suites.** Includes signed wrong-store/variant/test-mode events, malformed/oversized bodies, conflicting associations, unpaid status, duplicate/stale/same-version events, concurrent creation/update handling, and override preservation.
- API TypeScript and production web TypeScript passed.
- Next.js production build passed lint/type/build stages. Existing nonblocking legacy lint warnings remain.
- **7 isolated production HTTP smoke checks passed:** home/login load, unauthenticated dashboard redirect, unauthenticated reviews rejection, development design/document demos closed, invalid webhook rejected.
- Security-tooling checks passed for ZIP Buffer extraction, strip options, output-less extraction, tar.gz extraction and local Git query.
- **Serverless packaging passed for six Lambda functions**, with all actual artifacts verified to target Node.js 22. The temporary configuration removes dashboard organization linkage only for this local check; the actual service configuration is retained.
- A clean `npm ci --ignore-scripts` was exercised during the dependency migration; final workspace override resolution was then installed and checked with the tooling/package checks.
- Full and production npm audit evidence is saved in `docs/benchmarks/HIGH_SECURITY_ALL_AFTER.json` and `HIGH_SECURITY_PRODUCTION_AFTER.json`. The original baseline remains in `OPEN_SOURCE_DEPENDENCY_AUDIT.json`.

The production build and Lambda artifacts from these checks deliberately use **synthetic credentials and an unreachable loopback database**. They are validation artifacts, not deployable production artifacts. Rebuild through the normal deployment pipeline with the real provider configuration.

## Repeatable local checks

Use Node 22 and install from the root lockfile. Lifecycle scripts were disabled during the security install to avoid unrelated optional benchmark downloads.

```sh
npm run check:security-tooling
npm run check:security-production
npm run check:security-api-package
npm run test:api -- --silent
npm audit --omit=dev
npm audit
```

The production checker runs a build with fake credentials and starts a temporary loopback-only server. `--smoke-only` reuses an existing isolated build. Its default port is 8012; override `ARQ_SMOKE_PORT` if needed. The API checker packages locally with fake credentials and does not deploy. Neither script prints the generated signing material.

## Before production rollout

- Rebuild with production settings and perform the authenticated staging/billing-provider smoke test; local synthetic checks do not establish live billing interoperability.
- Configure `LEMONSQUEEZY_STORE_ID`, `LEMONSQUEEZY_VARIANT_ID` and `LEMONSQUEEZY_WEBHOOK_SECRET`. `LEMONSQUEEZY_TEST_MODE=false` is the live default; use `true` only for an intentionally isolated test environment. Missing/invalid configuration fails closed with 503.
- Reconcile legacy duplicate/inconsistent subscription records and confirm the selected variant represents the intended paid plan. Only the existing single Pro variant/status set is supported; this patch does not add trial-plan entitlement rules or multi-plan billing.
- Review/deploy additive subscription watermark fields through normal staging. Do not delete subscription records, usage ledgers or manual grants to roll back.
- Address the remaining moderate advisories and the original medium source findings before claiming comprehensive open-source/production security readiness. A license and private security-reporting policy are still separate publication tasks.
