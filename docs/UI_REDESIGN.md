# Dashboard redesign

## Scope and direction — 2026-12-13

The user requested a UI redesign and previously delegated ordinary implementation decisions without repeated confirmation. This direction is selected autonomously from the existing product brief, not represented as a separately approved visual mockup. Preserve authentication, feature gates, data, subscriptions, review filters, task actions and backend contracts. No production deployment or model calls.

Mode: Operate. App owners read feedback at a desk and on smaller screens, often for extended sessions in ordinary ambient light. Use a light reading canvas with a dark navigation rail to separate navigation from evidence.

## Direction contract

**THESIS:** A feedback workspace organized around reading evidence and taking the next useful action. Replace stacked navigation and decorative analytics with clear hierarchy and compact, factual summaries.

**OWN-WORLD:** Deep green navigation, pale stone canvas, white reading surfaces, restrained teal actions, existing Lato UI typography, consistent outlined MUI icons, 12–16px surfaces, quiet dividers and explicit focus states. Sentiment uses both words and color.

**STORY:** Choose a workspace area, scan actual feedback distribution, filter reviews, read a source, then create a quest or investigate further. Disabled AI capabilities remain hidden through existing feature gates.

**FIRST VIEWPORT:** A 232px desktop rail, 72px workspace header, route-specific title and a reading area capped at 1280px. The review overview is a compact horizontal summary above a full-width review list; filter controls sit beside the list only when space permits. Mobile uses an explicitly labelled menu and a temporary drawer.

**FORM:** Product workspace with a persistent rail and document-like reading surfaces. `seed: none (unavailable)` — native design engine could not load in the sandbox; existing product truth and the user's autonomous-work direction govern the code-led design.

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance".

## Verification

Use a development-only, explicitly enabled preview with synthetic content. Inspect desktop and mobile, check keyboard navigation and feature-gated links, run relevant existing regression tests and production-source TypeScript. Do not claim a production deployment or live-data visual verification from a sample preview.

## What changed

- Replaced the top-bar/tabs/generic heading stack with `DashboardShell`: a shared sidebar, route title and focused content area across all dashboard routes.
- Added a dashboard-scoped MUI theme in `workspace-theme.ts`; retained existing fonts, libraries, authentication and APIs.
- Replaced oversized overview charts with accurate totals, sentiment percentages, store totals and topic counts.
- Restyled review cards with readable spacing, explicit sentiment labels and separate existing quest/deletion actions. Review text actions no longer sit over the body text.
- Made filters collapsible on mobile, labelled native select controls accessibly, and fixed debounced search so normal typing retains the full query. Kept all existing filter choices and active-filter removal.
- Applied the shared visual system to assistant/document forms, improved app labels, and removed obsolete tab-panel semantics from Documents now that navigation uses route links.
- Preserved optional feature visibility and existing active-quest counts. No new feature flag is enabled by the redesign.

## Preview and verification

Local preview: `http://127.0.0.1:8010/design-preview`, while the development server is running. To reproduce, start the existing Next.js development server with `DASHBOARD_DESIGN_PREVIEW=true` and open `/design-preview`. The page returns 404 outside development or without this opt-in.

The preview reuses the shipping shell, summary, cards, filters and forms. Review fixtures are explicitly synthetic. Search and sentiment filtering were driven through the rendered UI; mobile filter disclosure and navigation drawer were checked. Assistant/document forms are read-only; their actions and service calls were covered by existing unit tests, not exercised against live data.

Desktop was inspected at 1440 × 1000; mobile at 390 × 844. Captures are under `.impeccable/review/` (repository root). No generated raster assets ship in the UI. These JPEGs are browser evidence from the local synthetic preview.

Production-source TypeScript passes using a temporary config excluding legacy tests. The unmodified full-project type-check includes existing legacy test errors and is not claimed green. Focused UI regression run: **100 tests passed across 10 suites**, including review actions, filter behavior, feature-gated navigation, sign-out, document/assistant contracts and accessibility checks. Obsolete tests tied to the removed charts/MUI-menu behavior were updated to the current semantic UI. Existing old tests had asserted the search-input truncation bug; they now require the complete query.

## Scope and release limits

All dashboard routes inherit the new shell/theme. Detailed layout work focused on Reviews, filters, Documents and Ask your reviews. Quests, Progress, Command Center and semantic search retain their existing inner components; they have not each received a separate bespoke redesign or live-data visual walkthrough. Public marketing and authentication pages are outside this change.

No packages, paid services, infrastructure, database records or production deployments were changed. No paid AI calls were made. A normal authenticated staging smoke test, existing large-list behavior and production-build checks remain release responsibilities. This work does not claim completion of previously pending AI rollout or backend release gates.

## Design tooling

Impeccable was applied via its directly read skill/playbooks. The native design engine was unavailable at the initial context attempt; it was not downloaded or retried. Browser captures and source checks were performed with available tools. The unavailable engine's context, first-viewport and detector commands did not run. There is no generated or separately approved comp; this was a code-led redesign under the user's instruction to proceed autonomously.

See `apps/web/DESIGN.md` for the design system and source ownership.

## Final review — ship (scoped dashboard UI)

An independent finish reviewer requested three corrections: readable neutral/unclassified sentiment labels, a contrasting Create Quest hover, and scrolling navigation on short desktop windows. All were corrected and the reviewer returned **ship for the reviewed UI scope** after recapture. This is a design verdict, not production or live-data release approval.

Final evidence: `desktop.jpg`, `mobile.jpg`, `quest-hover.jpg`, `short-desktop.jpg`, and `mobile-navigation.jpg` under `.impeccable/review/`. The quest hover fixture shares the exact shipping action style but has a local-only handler; clicking it creates nothing. Its hover was measured as white text on `#104d40`. At 1280 × 540 the sidebar scrolled to its footer (540px client height, 639px content height). Neutral/unclassified labels use the readable secondary text color independently of their border.

The final regression run passed **100/100 tests in 10 suites**. Create Quest's older assertions were also aligned with its existing noninteractive “Quest Created” status, current BUG enum, and asynchronous error handling; the rejection fixture includes a valid JSON response and a non-retryable status so it does not accidentally exercise retry delays. No task-service business logic was changed.
