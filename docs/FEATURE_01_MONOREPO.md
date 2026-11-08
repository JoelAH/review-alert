# Feature 01 — Monorepo foundation

## What this teaches

A repository is a source-control boundary; a workspace is a dependency/build boundary; a deployment is a running service. One repository can contain two workspaces that deploy independently to the existing frontend host and AWS.

Root npm scripts select a workspace and run its existing command in that app's directory. This preserves app-local relative paths and environment lookup. Shared packages will be introduced only when later features need them.

## Migration

- Destination: the existing `review-alert` Git repository.
- Original web commit: `5e04b22`.
- Imported API commit: `e07925b` from the sibling `review-alert-api` repository.
- A local history-only merge preserves both ancestry chains without rewriting their commits.
- Existing web tracked files move into `apps/web`; root `.gitignore` and `.nvmrc` remain repository-wide.
- API tracked files are copied into `apps/api` without its `.git`, local generated output, or tracked Finder `.DS_Store` files.
- App-local manifests keep original dependency ranges; one root lockfile replaces app lockfiles.
- Local environment files remain ignored and app-local. The sibling API checkout is unchanged and is still a recovery source.

The source reorganization is intentionally separate from AI changes, test-baseline repairs, runtime upgrades, and business-service extraction.

## Deployment implications

Future deployment configuration must reference `apps/web` and `apps/api` and use the root lockfile. Review actual frontend provider/CI configuration before enabling deployment. An existing automatic deployment watching this repository could need its root/build commands updated before these changes are pushed.

The Lambda service identifier and resource configuration remain unchanged. Node 20 in the original configuration is a known issue scheduled for Feature 03, not a supported deployment recommendation.

## Verification record

Completed locally on 2026-11-08, on `codex/monorepo-setup`:

- [x] Both original commits are ancestors of the migration branch (`git merge-base --is-ancestor`). History-only merge commit: `50810b2`.
- [x] Compared 289 moved web tracked files and 26 imported API tracked files against their original commits: no content differences. The comparison excludes intentional manifest/lock/root configuration changes and omitted Finder metadata.
- [x] `npm install --ignore-scripts --no-audit --no-fund` and `npm ls --workspaces --depth=0` passed. A second clean `npm ci --ignore-scripts --no-audit --no-fund --offline` passed in a temporary directory containing only the root lock/manifest and workspace manifests; it did not rely on this checkout's existing node_modules.
- [x] Root workspace command forwarding was exercised through the web build/tests and API packaging. No dev handler was invoked against external services.
- [x] `npm run build:web` passed compilation, lint/type checks, static generation, and trace collection. The sandboxed attempt first failed to reach Google Fonts; retry with approved network access passed. Existing lint/duplicate-index/Browserslist warnings remain.
- [x] `npm run test:web -- --runInBand --silent --watch=false src/lib/utils/__tests__/planOverride.test.ts src/lib/utils/__tests__/emailValidation.test.ts src/lib/models/__tests__/quest.client.test.ts`: **3 suites / 45 tests passed**.
- [x] `npm run build:api` passed with build-only placeholder environment values and no deployment. Both packaged Lambda handlers also imported successfully in isolated Node 22 processes without invoking them. Handler names and legacy runtime declarations are unchanged; archives contain no environment files.
- [x] Environment files, `.next`, `.serverless`, and node_modules are ignored. No new unignored environment/build/dependency files were found. The sibling API checkout remains clean.

Both apps retain their original direct dependency versions except `@types/node`, which resolves to 22.20.5 to satisfy their existing Node 22 manifest requirements. The original frontend lockfile had Node 20 typings despite declaring `^22`; the backend had an earlier Node 22 typings patch. Web/API Mongoose remain 8.22.1 and 8.23.1 respectively. No AI packages were added.

The full web suite was not rerun in this structural feature. Existing review/quest baseline failures and the backend placeholder test are explicitly deferred to Feature 02. Production hosting settings, deployment, runtime migration, and provider connectivity were not validated or changed.

The prior audit found failing review/quest tests and a backend placeholder test script. Feature 01 does not silently change or suppress those failures.

## Rollback

No application changes are deployed. The two original commits remain reachable in Git, and the original API checkout remains intact. Review or discard the uncommitted migration changes without rewriting source history. Restore provider build-root settings only if they were changed in a separately approved deployment flow.

## Next learning checkpoint

Review how root scripts select `apps/web` or `apps/api`, why each app still has its own package manifest, and why the shared lockfile does not combine deployments. Stop for owner review before Feature 02; the next feature traces one review through the existing classifier and establishes regression tests.
