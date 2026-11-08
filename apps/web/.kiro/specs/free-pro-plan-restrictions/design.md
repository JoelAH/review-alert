# Design Document: Free / Pro Plan Restrictions

## Overview

This feature introduces a two-tier access model (Free vs Pro) into ReviewQuest. The subscription system (LemonSqueezy, `SubscriptionProvider`) already exists and is the single source of truth for plan status. The work here is purely about reading that status and enforcing limits in the right places — no new billing infrastructure is needed.

Two limits are enforced:

| Limit | Free | Pro |
|---|---|---|
| Tracked apps | 1 | 50 |
| Reviews shown on feed | 5 (most recent) | Unlimited (paginated) |

The design follows a **fail-closed** principle: any ambiguity in subscription state (null, error, missing context) defaults to Free plan restrictions.

---

## Architecture

### Layered Enforcement

Plan gating is applied at two layers:

1. **Server layer** — `onSaveApp` server action enforces the app cap before writing to MongoDB. This is the authoritative enforcement point and cannot be bypassed by client-side manipulation.

2. **Client layer** — `SubscriptionProvider` context (already populated in `DashboardLayout`) drives all UI decisions: which dialog to open, whether to show the upsell modal, how many reviews to display, and whether to show the upgrade prompt.

The client layer is a UX convenience; the server layer is the security boundary.

```mermaid
flowchart TD
    A[DashboardLayout - Server Component] -->|fetches subscription + user| B[SubscriptionProvider]
    A -->|fetches user.apps| C[DashboardUserProvider]
    B --> D[useIsPro hook]
    C --> E[applyAppCap utility]
    D --> E
    E -->|capped apps list| F[CommandCenterTab]
    D --> G[FeedTab]
    G -->|applyReviewLimit| H[Rendered reviews]
    G -->|shouldShowUpgradePrompt| I[FeedUpgradePrompt]
    G -->|shouldShowLoadMore| J[Load More button]
    F -->|isPro + appCount| K{Add New App click}
    K -->|free + >=1 app| L[UpsellModal]
    K -->|pro or 0 apps| M[Add App Dialog]
    F -->|form submit| N[onSaveApp server action]
    N -->|checks plan + app count| O{Limit check}
    O -->|over limit| P[Return error]
    O -->|under limit| Q[Save to MongoDB]
```

### Data Flow: Dashboard Load

```mermaid
sequenceDiagram
    participant Browser
    participant DashboardLayout as DashboardLayout (Server)
    participant MongoDB
    participant SubscriptionProvider
    participant DashboardUserProvider

    Browser->>DashboardLayout: GET /dashboard/*
    DashboardLayout->>MongoDB: getUser(uid)
    DashboardLayout->>MongoDB: getSubscriptionByUid(uid)
    MongoDB-->>DashboardLayout: user doc + subscription doc
    DashboardLayout->>DashboardLayout: formatUser() + formatSubscription()
    DashboardLayout->>SubscriptionProvider: subscription prop
    DashboardLayout->>DashboardUserProvider: user prop (full, uncapped)
    Note over DashboardUserProvider: Client components read<br/>full user.apps from context
    Note over SubscriptionProvider: Client components derive<br/>isPro and apply caps locally
```

The user's full `apps` array is passed through `DashboardUserProvider` unchanged. Client components call `applyAppCap(user.apps, isPro)` to get the display-safe list. The database is never modified.

---

## Components and Interfaces

### 1. `isPro` Utility Function

**Location:** `src/lib/utils/planUtils.ts`

A pure function that encapsulates the plan classification logic from Requirement 1. Used by both the `useIsPro` hook and the server action.

```typescript
import { Subscription } from '@/lib/models/client/subscription';

/**
 * Returns true if the subscription represents an active Pro plan.
 * Defaults to false (Free) for any null, undefined, or unrecognised state.
 */
export function isPro(subscription: Subscription | null | undefined): boolean {
  if (!subscription) return false;
  if (subscription.status === 'active') return true;
  if (
    subscription.status === 'cancelled' &&
    subscription.expiresAt &&
    new Date(subscription.expiresAt) > new Date()
  ) {
    return true;
  }
  return false;
}
```

A server-side counterpart lives in `src/lib/utils/planUtils.server.ts` (marked `"server-only"`) and imports from the server subscription model. It accepts a `SubscriptionDocument | null` and applies the same logic.

### 2. `useIsPro` Hook

**Location:** `src/lib/hooks/useIsPro.ts`

A thin client-side hook that reads from `SubscriptionProvider` and delegates to `isPro`.

```typescript
'use client';
import { useSubscription } from '@/components/dashboard/SubscriptionProvider';
import { isPro } from '@/lib/utils/planUtils';

export function useIsPro(): boolean {
  const subscription = useSubscription();
  return isPro(subscription);
}
```

### 3. `applyAppCap` Utility

**Location:** `src/lib/utils/planUtils.ts`

A pure function that returns a display-safe slice of the apps array. It never mutates the input.

```typescript
export const FREE_APP_LIMIT = 1;
export const PRO_APP_LIMIT = 50;

/**
 * Returns the subset of apps a user should see based on their plan.
 * Does NOT modify the original array.
 */
export function applyAppCap<T>(apps: T[], isProUser: boolean): T[] {
  const limit = isProUser ? PRO_APP_LIMIT : FREE_APP_LIMIT;
  return apps.slice(0, limit);
}
```

### 4. `applyReviewLimit` Utility

**Location:** `src/lib/utils/planUtils.ts`

Controls how many reviews are shown on the feed for free-plan users.

```typescript
export const FREE_REVIEW_LIMIT = 5;

/**
 * Returns the reviews to display and the total hidden count.
 */
export function applyReviewLimit(
  reviews: Review[],
  totalCount: number,
  isProUser: boolean
): { visibleReviews: Review[]; hiddenCount: number } {
  if (isProUser) {
    return { visibleReviews: reviews, hiddenCount: 0 };
  }
  const visible = reviews.slice(0, FREE_REVIEW_LIMIT);
  const hiddenCount = Math.max(0, totalCount - FREE_REVIEW_LIMIT);
  return { visibleReviews: visible, hiddenCount };
}
```

### 5. `shouldShowUpgradePrompt` and `shouldShowLoadMore` Utilities

**Location:** `src/lib/utils/planUtils.ts`

Pure predicate functions that drive conditional rendering in `FeedTab`.

```typescript
export function shouldShowUpgradePrompt(
  isProUser: boolean,
  totalCount: number
): boolean {
  return !isProUser && totalCount > FREE_REVIEW_LIMIT;
}

export function shouldShowLoadMore(
  isProUser: boolean,
  hasMore: boolean,
  displayedCount: number
): boolean {
  if (!isProUser && displayedCount >= FREE_REVIEW_LIMIT) return false;
  return hasMore;
}
```

### 6. `UpsellModal` Component

**Location:** `src/components/dashboard/UpsellModal.tsx`

A focused MUI `Dialog` shown when a free-plan user tries to add a second app. It reuses the same checkout flow as `SubscriptionSection`.

```typescript
interface UpsellModalProps {
  open: boolean;
  onClose: () => void;
}
```

Key design decisions:
- Calls `POST /api/subscription/checkout` directly (same as `SubscriptionSection.handleCheckout`), so checkout logic is not duplicated — it can be extracted to a shared `startCheckout()` helper in `src/lib/utils/checkoutUtils.ts`.
- Uses `StarIcon` and the same blue gradient header as `SubscriptionSection` for visual consistency.
- Displays the specific limit message: "The free plan supports 1 tracked app. Upgrade to Pro to track up to 50 apps."

### 7. `FeedUpgradePrompt` Component

**Location:** `src/components/dashboard/FeedUpgradePrompt.tsx`

A banner rendered below the last visible review card when a free-plan user has more than 5 reviews available.

```typescript
interface FeedUpgradePromptProps {
  hiddenCount: number;
}
```

Displays: "You have {hiddenCount} more review{s} — upgrade to Pro to see them all." with a checkout CTA button.

### 8. Modified `CommandCenterTab`

The existing `handleOpenAppDialog` function gains plan-awareness:

```typescript
const handleOpenAppDialog = (store = null, isEdit = false, appId?: string) => {
  // Upsell gate: free users who already have >=1 app see the modal
  if (!isProUser && !isEdit && cappedApps.length >= FREE_APP_LIMIT) {
    setUpsellModalOpen(true);
    return;
  }
  // ... existing dialog logic
};
```

`trackedApps` is replaced by `cappedApps = applyAppCap(user?.apps ?? [], isProUser)` so the displayed list and the count check are always consistent.

### 9. Modified `FeedTab`

`FeedTab` gains a `isProUser` prop (or reads from `useIsPro` directly). The review rendering section is updated:

```typescript
const { visibleReviews, hiddenCount } = applyReviewLimit(reviews, totalCount, isProUser);
```

The `visibleReviews` array replaces `reviews` in the render loop. The `Load More` button is gated by `shouldShowLoadMore`. `FeedUpgradePrompt` is rendered after the last review card when `shouldShowUpgradePrompt` is true.

### 10. Modified `onSaveApp` Server Action

The server action fetches the user's subscription and enforces the app cap before saving:

```typescript
// After fetching the user document:
const subscriptionDoc = await getSubscriptionByUid(decoded.uid);
const userIsPro = isProServer(subscriptionDoc);
const appLimit = userIsPro ? PRO_APP_LIMIT : FREE_APP_LIMIT;

if (!appId && (user.apps?.length ?? 0) >= appLimit) {
  return {
    errors: [
      userIsPro
        ? `Pro plan supports up to ${PRO_APP_LIMIT} apps. Please remove an app before adding a new one.`
        : `Free plan supports ${FREE_APP_LIMIT} app. Upgrade to Pro to track up to ${PRO_APP_LIMIT} apps.`
    ]
  };
}
```

This check only applies to new app additions (`!appId`). Edits to existing apps are always allowed.

---

## Data Models

No schema changes are required. The existing `User.apps` array and `Subscription` document are sufficient.

### Plan Constants

```typescript
// src/lib/utils/planUtils.ts
export const FREE_APP_LIMIT = 1;
export const PRO_APP_LIMIT = 50;
export const FREE_REVIEW_LIMIT = 5;
```

### Type Additions

```typescript
// src/lib/models/client/user.ts (no change needed — apps array already exists)

// New prop on FeedTab:
interface FeedTabProps {
  user: User | null;
  highlightedReviewId?: string | null;
  onQuestCountChange?: () => void;
  // isProUser is read internally via useIsPro() — no prop needed
}
```

`FeedTab` reads plan status via `useIsPro()` internally rather than accepting it as a prop, keeping the interface stable and avoiding prop-drilling.

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Active subscription is always Pro

*For any* subscription object with `status === 'active'`, regardless of all other fields, `isPro` SHALL return `true`.

**Validates: Requirements 1.1**

---

### Property 2: Cancelled-but-valid subscription is Pro

*For any* subscription object with `status === 'cancelled'` and an `expiresAt` date strictly in the future, `isPro` SHALL return `true`.

**Validates: Requirements 1.2**

---

### Property 3: Non-pro statuses always yield Free

*For any* subscription object whose `status` is one of `{expired, past_due, paused, unpaid}`, and for a `null` subscription, `isPro` SHALL return `false`.

**Validates: Requirements 1.3, 1.4, 8.1, 8.3**

---

### Property 4: Free-plan app cap is enforced server-side

*For any* free-plan user who already has 1 or more apps, calling `onSaveApp` to add a new app SHALL return an error (not succeed), regardless of the number of existing apps.

**Validates: Requirements 2.1**

---

### Property 5: Pro-plan app cap is enforced server-side

*For any* pro-plan user who already has 50 or more apps, calling `onSaveApp` to add a new app SHALL return an error, regardless of the exact count above 50.

**Validates: Requirements 2.2**

---

### Property 6: App cap is non-destructive

*For any* apps array and any plan status, `applyAppCap` SHALL return a new array that is a prefix of the original, and the original array SHALL remain unchanged.

**Validates: Requirements 3.1, 3.2, 3.3**

---

### Property 7: Free-plan review limit is at most 5

*For any* array of reviews and any `totalCount`, when `isProUser` is `false`, `applyReviewLimit` SHALL return a `visibleReviews` array of length at most `FREE_REVIEW_LIMIT` (5).

**Validates: Requirements 5.1, 5.3, 5.4**

---

### Property 8: Pro-plan review limit is identity

*For any* array of reviews, when `isProUser` is `true`, `applyReviewLimit` SHALL return the full reviews array unchanged with `hiddenCount === 0`.

**Validates: Requirements 5.2**

---

### Property 9: Hidden count is correct

*For any* `totalCount > FREE_REVIEW_LIMIT` and `isProUser === false`, the `hiddenCount` returned by `applyReviewLimit` SHALL equal `totalCount - FREE_REVIEW_LIMIT`.

**Validates: Requirements 6.2**

---

### Property 10: Upgrade prompt visibility is consistent with plan and count

*For any* combination of `isProUser` and `totalCount`, `shouldShowUpgradePrompt` SHALL return `true` if and only if `isProUser === false` AND `totalCount > FREE_REVIEW_LIMIT`.

**Validates: Requirements 6.1, 6.4, 6.5**

---

### Property 11: Load More is hidden for free users at the limit

*For any* free-plan user where `displayedCount >= FREE_REVIEW_LIMIT`, `shouldShowLoadMore` SHALL return `false`, regardless of `hasMore`.

**Validates: Requirements 7.1**

---

### Property 12: Upsell modal is shown for free users with apps

*For any* free-plan user with `appCount >= FREE_APP_LIMIT`, the "Add New App" click handler SHALL set `upsellModalOpen = true` and SHALL NOT open the add-app dialog.

**Validates: Requirements 4.1**

---

## Error Handling

| Scenario | Behaviour |
|---|---|
| `getSubscriptionByUid` throws in `onSaveApp` | Catch the error, default to Free limits, return a user-facing error message |
| `SubscriptionProvider` receives `null` | `useIsPro()` returns `false`; all Free restrictions apply |
| `onSaveApp` returns `{ errors }` for plan limit | `CommandCenterTab` displays the error in the existing `Alert` inside the app dialog |
| Review API returns an error | Existing error handling in `FeedTab` / `useReviews` is unchanged; the plan limit is applied to whatever reviews are available |
| `applyAppCap` called with empty array | Returns `[]` — no error |
| `applyReviewLimit` called with empty array | Returns `{ visibleReviews: [], hiddenCount: 0 }` — no error |

The fail-closed principle is enforced at every boundary: when subscription state is unknown, the system behaves as if the user is on the Free plan.

---

## Testing Strategy

### Unit Tests (example-based)

- `isPro(null)` → `false`
- `isPro(undefined)` → `false`
- `isPro({ status: 'active', ... })` → `true`
- `isPro({ status: 'cancelled', expiresAt: yesterday })` → `false`
- `isPro({ status: 'cancelled', expiresAt: tomorrow })` → `true`
- `UpsellModal` renders with correct message text and upgrade button
- `UpsellModal` calls `onClose` when dismiss button is clicked
- `FeedUpgradePrompt` renders correct hidden count
- `CommandCenterTab` shows normal dialog when free user has 0 apps
- `CommandCenterTab` shows upsell modal when free user has 1 app

### Property-Based Tests

Using **fast-check** (already compatible with the Jest setup in this project).

Each property test runs a minimum of 100 iterations.

**Tag format:** `Feature: free-pro-plan-restrictions, Property {N}: {property_text}`

| Property | Generator | Assertion |
|---|---|---|
| P1: Active → isPro | `fc.record({ status: fc.constant('active'), expiresAt: fc.option(fc.date()) })` | `isPro(sub) === true` |
| P2: Cancelled+future → isPro | `fc.record({ status: fc.constant('cancelled'), expiresAt: fc.date({ min: tomorrow }) })` | `isPro(sub) === true` |
| P3: Non-pro statuses → !isPro | `fc.constantFrom('expired', 'past_due', 'paused', 'unpaid', null)` | `isPro(sub) === false` |
| P4: Free user + >=1 app → server rejects | Generate free user with 1..10 apps, call `onSaveApp` | Returns `{ errors: [...] }` |
| P5: Pro user + >=50 apps → server rejects | Generate pro user with 50..60 apps, call `onSaveApp` | Returns `{ errors: [...] }` |
| P6: applyAppCap is non-destructive | `fc.array(fc.record({...}), { minLength: 0, maxLength: 100 })` | Original array unchanged; result is prefix |
| P7: Free review limit ≤ 5 | `fc.array(fc.record({...}), { minLength: 0, maxLength: 50 })` | `visibleReviews.length <= 5` |
| P8: Pro review limit is identity | Same array generator, `isProUser = true` | `visibleReviews === reviews` (same ref or deep equal) |
| P9: Hidden count correct | `fc.integer({ min: 6, max: 1000 })` for totalCount | `hiddenCount === totalCount - 5` |
| P10: Upgrade prompt logic | `fc.boolean()` × `fc.integer({ min: 0, max: 100 })` | `result === (!isPro && total > 5)` |
| P11: Load More hidden at limit | `fc.boolean()` for hasMore, `fc.integer({ min: 5, max: 20 })` for displayedCount | `shouldShowLoadMore(false, hasMore, count) === false` |
| P12: Upsell modal for free+apps | `fc.integer({ min: 1, max: 50 })` for appCount | Handler sets `upsellModalOpen = true` |

### Integration Tests

- `onSaveApp` with a real (test) MongoDB connection: free user with 1 app is rejected; free user with 0 apps succeeds.
- `onSaveApp` with a real connection: pro user with 49 apps succeeds; pro user with 50 apps is rejected.

### Manual / Visual Checks

- Upsell modal renders correctly on mobile (MUI responsive layout)
- Feed upgrade prompt is visually distinct from review cards
- Subscription cancel flow still works after plan-gating changes
