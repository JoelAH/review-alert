# Agent connections

The local implementation is disabled by default. There is no hosted pilot or directory listing yet. The original Better Auth investigation is historical. The new issuer uses @node-oauth/oauth2-server 5.3.1 with a MongoDB record per connection. This keeps Firebase login and avoids the earlier multi-document transaction retry issue.

## What happens when someone connects

1. The agent discovers OAuth through the web application's protected resource metadata. Its registered client ID and exact HTTPS callback must match server configuration.
2. The browser signs in through Firebase and opens Agent connections. The customer selects apps. The backend verifies their session and looks up those internal app IDs on their own account.
3. The issuer returns a 90-second authorization code. The OAuth library verifies the S256 PKCE proof. A conditional MongoDB update replaces the code with hashed credentials. Only the update that still matches the unspent code can succeed.
4. Each read checks the current token, resource, client, expiration, connection, account and selected apps. The tool checks again before returning data. Removing access blocks subsequent reads. Previously delivered excerpts can remain with the external service.
5. Access lasts 15 minutes, refresh credentials last seven days and the grant lasts at most 30 days. Refresh replaces both credentials. Reusing a spent refresh credential revokes the connection.

## Feature map

| Feature | Implementation and remaining evidence |
| --- | --- |
| 01 Transport | Node 22 Lambda, official MCP SDK 2.6.0 and bounded JSON. The packaged handler imports locally. The Better Auth timeout warning belongs to the old compatibility test. |
| 02 Permissions | API libs/mcp/grants.ts intersects selected IDs with current ownership. Mixed scopes fail together. MongoDB creates unique sparse credential indexes, expiration indexes and shared counter indexes before serving. Live M0 concurrency remains unverified. |
| 03 OAuth | API libs/mcp/oauth.ts and web .well-known routes. Predefined public clients only. No dynamic registration. Tests cover wrong verifier, resource mismatch, competing exchanges, rotation and replay with a simulated database. |
| 04 Consent | /dashboard/connections lists current apps and grants. Customers can reduce a selection or revoke. Connect again to add apps. A fresh browser sign-in and real callback still need a pilot. |
| 05 Read tools | listApps, listReviews, getReview, getReviewStatistics and getReviewTrends. Pass internal IDs from listApps. Lists return up to 20 rows with a before cursor. Counts use stored reviews over a half-open UTC window, default 30 days, maximum 366. |
| 06 Semantic tools | searchReviews and searchDocuments reuse existing retrieval, source checks, vector cache and AI budgets. Search matches are partial. Review indexing can be enabled per tenant/app. Documents must already be published by the existing document pipeline. |
| 07 Claude | Predefined client support and local tests. Live remote pilot pending. |
| 08 ChatGPT | Same backend and a separate predefined client. Real account eligibility, callback, review and distribution remain pending. |

## Isolated pilot configuration

Set MCP_PACKAGE=true in the packaging process to include the seventh Lambda. The API Gateway route POST /mcp-gateway is private. The Next.js relay uses REVIEW_API_URL and BACKEND_API_KEY server-side. The agent connects only to the web origin plus /api/mcp.

Both applications need MCP_ENABLED=true and identical MCP_ORIGIN values such as https://example.invalid without a trailing slash. Configure Firebase, DB_URI and existing backend credentials as usual. Set the API's MCP_CLIENTS to a JSON object. Start with Claude alone.

```json
{"claude":"https://claude.ai/api/mcp/auth_callback"}
```

Use [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), select OAuth and your own OAuth client, enter claude as the client ID and leave the secret empty. For a subsequent [ChatGPT integration](https://developers.openai.com/plugins/build/auth), add chatgpt with the exact HTTPS callback supplied for that integration. Confirm support for a predefined public client on the target account. Neither connection has been tried with the live services.

Set MCP_SEMANTIC_ENABLED=true only after configuring search flags, indexes, the provider and budgets. [Automatic customer indexing](CUSTOMER_INDEXING.md) covers Pro eligibility, scheduled backfill, spend controls and rollback. The MCP_INDEX_APPS list applies only in manual pilot mode. Document ingestion is managed separately.

The initial fixed minute limits are 120 gateway operations globally, 30 authenticated MCP requests per account, 20 management operations per account and five semantic calls per account. Existing AI usage controls still apply. The global limit is shared, so add upstream traffic controls before a broad rollout. Tool logs contain operation and outcome metadata. There is no separate long-term audit dashboard.

## Verification

Run npm run test:api -- --silent, npm run test:web -- --runInBand --watch=false src/app/api/mcp, npm run check:mcp and MCP_PACKAGE=true npm run check:security-api-package. The compatibility command includes the earlier rejected adapter reproduction. The API suite exercises the replacement issuer.

622 backend tests, three MCP relay tests, 11 compatibility checks and seven local production smoke checks passed. API and web build TypeScript configs passed. The wider web test typecheck has existing errors. Five login navigation tests also failed with the original component. The dependency audit reported 38 moderate advisories and zero high or critical findings.

Before rollout, use an isolated database with two test accounts and at least two owned apps. Verify unique indexes, concurrent redemption across instances, TTL cleanup, revocation during retrieval, and request latency under load. Confirm the hosted proxy forwards the OAuth challenge and discovery paths. In Claude, select one app, ask for login complaints, compare citations and exact counts, try the unselected and foreign app, narrow or revoke and retry. Repeat with ChatGPT when available. Use synthetic data and a separately capped embedding allowance. Record actual results before claiming compatibility.

Disable MCP_ENABLED on both surfaces to stop access. Remove client registrations to disable individual clients and revoke affected grants before re-enabling. Disable indexing separately. No customer review migration is required.
