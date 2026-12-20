# AppReviewQuest workspace design

Applies to `/dashboard/*`. Public marketing pages retain their existing design. Implemented 2026-12-13 after the user's request to redesign the UI; visual direction was selected autonomously under their prior instruction to continue without repeated confirmation.

## Purpose and direction

An operating workspace for app owners reading feedback and deciding what to improve. A dark green navigation rail separates navigation from the quiet, light reading canvas. Compact summaries lead into actual reviews. Avoid decorative charts, fabricated trends, competing page headings, or prominent controls for unavailable capabilities.

## Source of truth

- `src/components/dashboard/workspace-theme.ts`: scoped MUI palette, typography and component defaults.
- `src/components/dashboard/DashboardShell.tsx`: navigation, page headings, layout, mobile drawer, focus and reduced-motion treatment.
- `src/components/dashboard/ReviewOverview.tsx`: source totals, sentiments, calculated percentages, store totals and nonzero topic counts.
- `src/components/dashboard/ReviewFilters.tsx`: native accessible selects, debounced search, active-filter chips and mobile disclosure.
- `src/components/dashboard/ReviewCard.tsx`: readable review body, explicit sentiment text, platform/category/priority icons and separate actions.

## Tokens

| Role | Value |
| --- | --- |
| Navigation | `#142d25` |
| Selected navigation | `#2b4638` |
| Logo tile | `#d4f1a5` |
| Primary action | `#176957` / hover `#104d40` |
| Canvas / surface | `#f5f6f2` / `#ffffff` |
| Primary / secondary text | `#202d28` / `#64716a` |
| Divider | `#e1e7e0` |
| Positive / negative | `#287451` / `#b74c42` |
| Warning | `#94641e` |
| Surface / control corners | 14px / 9px |
| Font | Existing Lato, 400 and 700 |

Use outlined MUI icons. Sentiment always has a text label; color is supplementary. Platform brand colors remain in platform icons. No new illustrations, raster assets, fonts, packages or services were added. Quest action hover uses white text on primary.dark; neutral/unclassified sentiment labels use secondary text independently of their border hue.

## Layout and responsive behavior

Desktop rail: 232px, fixed, visible from MUI `md` (900px). Header: 72px. Main content: max 1280px with 16/24/32px responsive padding. Filters: 264px beside the review list from `lg` (1200px); above it at smaller widths. The filter disclosure is initially collapsed below `lg`. Summary uses four columns on desktop and two on phones; explanatory captions hide on the smallest screens. Store totals wrap in a single horizontal flow.

Mobile navigation is an explicitly labelled temporary drawer with keyboard dismissal and focus management supplied by MUI. Controls have visible focus outlines. The skip link targets the main content. The desktop rail scrolls at short window heights so all destinations and account controls remain reachable. Motion is limited to existing UI transitions and border feedback, disabled under reduced-motion preference.

## Product behavior and evidence

Keep existing authorization and feature gates authoritative. The shell hides AI search, documents and assistant links until enabled individually. Sign-out retains Firebase and server-session operations. Quest counts use the existing quest service and fail quietly without hiding navigation. Review deletion keeps its confirmation dialog; task creation uses the existing component. No backend/API contracts changed.

`/design-preview` requires development mode and `DASHBOARD_DESIGN_PREVIEW=true`. It uses labelled synthetic reviews and disables consequential actions. Assistant/document forms are read-only there; they do not demonstrate an actual investigation or upload. Other preview areas explicitly describe their limited coverage. Production returns 404 for this route.

Visual captures and validation notes are recorded in `../../docs/UI_REDESIGN.md`. Authenticated live-data, large-list virtualization and production deployment need their normal release checks; synthetic screenshots do not establish those outcomes.
