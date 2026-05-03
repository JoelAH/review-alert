# Implementation Plan: Free / Pro Plan Restrictions

## Overview

This plan implements a two-tier access model (Free vs Pro) for ReviewQuest. The work is split into: (1) creating shared plan-gating utilities and constants, (2) enforcing the app limit server-side, (3) adding client-side UI gating in CommandCenterTab and FeedTab, and (4) building the UpsellModal and FeedUpgradePrompt components. Property-based tests use fast-check to validate the 12 correctness properties defined in the design.

## Tasks

- [x] 1. Create plan utility functions and constants
  - [x] 1.1 Create `src/lib/utils/planUtils.ts` with `isPro`, `applyAppCap`, `applyReviewLimit`, `shouldShowUpgradePrompt`, `shouldShowLoadMore`, and plan constants (`FREE_APP_LIMIT = 1`, `PRO_APP_LIMIT = 50`, `FREE_REVIEW_LIMIT = 5`)
    - Export the `isPro(subscription)` function that returns `true` for `active` status and for `cancelled` status with a future `expiresAt` date, `false` for all other cases including `null`/`undefined`
    - Export `applyAppCap<T>(apps: T[], isProUser: boolean): T[]` that returns `apps.slice(0, limit)` without mutating the input
    - Export `applyReviewLimit(reviews, totalCount, isProUser)` returning `{ visibleReviews, hiddenCount }`
    - Export `shouldShowUpgradePrompt(isProUser, totalCount)` and `shouldShowLoadMore(isProUser, hasMore, displayedCount)`
    - Import `Subscription` from `@/lib/models/client/subscription`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 3.1, 3.2, 3.3, 5.1, 5.2, 5.3, 5.4, 6.1, 6.4, 6.5, 7.1, 7.2_

  - [x] 1.2 Create `src/lib/utils/planUtils.server.ts` with server-side `isProServer` function
    - Mark with `"server-only"` import
    - Import `SubscriptionDocument` from `@/lib/models/server/subscription`
    - Implement the same Pro classification logic as the client `isPro` but accepting `SubscriptionDocument | null`
    - Export `isProServer(subscriptionDoc)` function
    - _Requirements: 1.1, 1.2, 1.3, 1.4_

  - [x] 1.3 Create `src/lib/hooks/useIsPro.ts` client hook
    - Mark with `"use client"`
    - Import `useSubscription` from `@/components/dashboard/SubscriptionProvider` and `isPro` from `@/lib/utils/planUtils`
    - Return `isPro(subscription)` as a boolean
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 8.1_

  - [ ]* 1.4 Install fast-check and write property tests for plan utilities
    - Install `fast-check` as a dev dependency
    - Create `src/lib/utils/__tests__/planUtils.property.test.ts`
    - **Property 1: Active subscription is always Pro** — generate subscriptions with `status: 'active'` and arbitrary other fields; assert `isPro(sub) === true`
    - **Validates: Requirements 1.1**
    - **Property 2: Cancelled-but-valid subscription is Pro** — generate subscriptions with `status: 'cancelled'` and `expiresAt` in the future; assert `isPro(sub) === true`
    - **Validates: Requirements 1.2**
    - **Property 3: Non-pro statuses always yield Free** — generate subscriptions with status from `{expired, past_due, paused, unpaid}` and `null`; assert `isPro(sub) === false`
    - **Validates: Requirements 1.3, 1.4, 8.1, 8.3**

  - [ ]* 1.5 Write property tests for `applyAppCap` and review utilities
    - Add to `src/lib/utils/__tests__/planUtils.property.test.ts`
    - **Property 6: App cap is non-destructive** — generate arrays of arbitrary objects and both plan states; assert result is a prefix of original and original is unchanged
    - **Validates: Requirements 3.1, 3.2, 3.3**
    - **Property 7: Free-plan review limit is at most 5** — generate review arrays and totalCount; assert `visibleReviews.length <= FREE_REVIEW_LIMIT` when `isProUser` is `false`
    - **Validates: Requirements 5.1, 5.3, 5.4**
    - **Property 8: Pro-plan review limit is identity** — generate review arrays; assert `visibleReviews` equals the full input array and `hiddenCount === 0` when `isProUser` is `true`
    - **Validates: Requirements 5.2**
    - **Property 9: Hidden count is correct** — generate `totalCount > 5` and `isProUser === false`; assert `hiddenCount === totalCount - FREE_REVIEW_LIMIT`
    - **Validates: Requirements 6.2**

  - [ ]* 1.6 Write property tests for `shouldShowUpgradePrompt` and `shouldShowLoadMore`
    - Add to `src/lib/utils/__tests__/planUtils.property.test.ts`
    - **Property 10: Upgrade prompt visibility is consistent with plan and count** — generate `isProUser` boolean and `totalCount` integer; assert `result === (!isProUser && totalCount > FREE_REVIEW_LIMIT)`
    - **Validates: Requirements 6.1, 6.4, 6.5**
    - **Property 11: Load More is hidden for free users at the limit** — generate `hasMore` boolean and `displayedCount >= FREE_REVIEW_LIMIT`; assert `shouldShowLoadMore(false, hasMore, count) === false`
    - **Validates: Requirements 7.1**

- [x] 2. Checkpoint - Verify plan utilities
  - Ensure all tests pass, ask the user if questions arise.

- [-] 3. Enforce app limit server-side in `onSaveApp`
  - [x] 3.1 Modify `src/actions/onSaveApp.ts` to enforce plan-based app limits
    - Import `getSubscriptionByUid` from `@/lib/db/subscription` and `isProServer` from `@/lib/utils/planUtils.server`
    - Import `FREE_APP_LIMIT`, `PRO_APP_LIMIT` from `@/lib/utils/planUtils`
    - After fetching the user document and before the existing save logic, fetch the subscription via `getSubscriptionByUid(decoded.uid)`
    - Determine `userIsPro` via `isProServer(subscriptionDoc)`
    - For new app additions only (`!appId`): if `(user.apps?.length ?? 0) >= appLimit`, return `{ errors: [...] }` with a plan-specific message
    - Free error message: `"Free plan supports 1 app. Upgrade to Pro to track up to 50 apps."`
    - Pro error message: `"Pro plan supports up to 50 apps. Please remove an app before adding a new one."`
    - Allow edits to existing apps regardless of plan
    - Wrap subscription fetch in try/catch; on error, default to Free limits (fail-closed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 8.1, 8.2_

  - [ ]* 3.2 Write property tests for server-side app limit enforcement
    - Create `src/actions/__tests__/onSaveApp.planLimit.property.test.ts`
    - Mock `dbConnect`, `getUser`, `getSubscriptionByUid`, `checkAuth`, and `revalidatePath`
    - **Property 4: Free-plan app cap is enforced server-side** — generate free-plan users with 1–10 apps; assert `onSaveApp` returns `{ errors: [...] }` for new app additions
    - **Validates: Requirements 2.1**
    - **Property 5: Pro-plan app cap is enforced server-side** — generate pro-plan users with 50–60 apps; assert `onSaveApp` returns `{ errors: [...] }` for new app additions
    - **Validates: Requirements 2.2**

- [x] 4. Checkpoint - Verify server-side enforcement
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Create UpsellModal component
  - [x] 5.1 Create `src/components/dashboard/UpsellModal.tsx`
    - Mark with `"use client"`
    - Build an MUI `Dialog` component accepting `{ open: boolean; onClose: () => void }`
    - Display a blue gradient header with `StarIcon` matching `SubscriptionSection` styling
    - Display message: "The free plan supports 1 tracked app. Upgrade to Pro to track up to 50 apps."
    - Include a primary CTA `LoadingButton` that calls `POST /api/subscription/checkout` and redirects to the returned URL (same logic as `SubscriptionSection.handleCheckout`)
    - Include a secondary dismiss button that calls `onClose`
    - Handle loading and error states with toast notifications
    - _Requirements: 4.2, 4.3, 4.4_

  - [ ]* 5.2 Write unit tests for UpsellModal
    - Create `src/components/dashboard/__tests__/UpsellModal.test.tsx`
    - Test that the modal renders the correct limit message and upgrade button
    - Test that clicking dismiss calls `onClose`
    - Test that the checkout button triggers the fetch call
    - _Requirements: 4.2, 4.3, 4.4_

- [ ] 6. Integrate plan gating into CommandCenterTab
  - [ ] 6.1 Modify `src/components/dashboard/CommandCenterTab.tsx` to apply app cap and upsell gate
    - Import `useIsPro` from `@/lib/hooks/useIsPro`, `applyAppCap` and `FREE_APP_LIMIT` from `@/lib/utils/planUtils`, and `UpsellModal` from `./UpsellModal`
    - Add `const isProUser = useIsPro()` and `const [upsellModalOpen, setUpsellModalOpen] = useState(false)`
    - Replace `const trackedApps = user?.apps || []` with `const cappedApps = applyAppCap(user?.apps || [], isProUser)`
    - Use `cappedApps` for rendering the app list and for the count check
    - In `handleOpenAppDialog`: if `!isProUser && !isEdit && cappedApps.length >= FREE_APP_LIMIT`, set `upsellModalOpen = true` and return early instead of opening the dialog
    - Render `<UpsellModal open={upsellModalOpen} onClose={() => setUpsellModalOpen(false)} />` in the component JSX
    - Display server-returned plan-limit errors in the existing `Alert` within the app dialog
    - _Requirements: 3.1, 3.2, 4.1, 4.5, 8.2_

  - [ ]* 6.2 Write property test for upsell modal trigger logic
    - Create `src/components/dashboard/__tests__/CommandCenterTab.planGating.property.test.ts`
    - **Property 12: Upsell modal is shown for free users with apps** — generate `appCount >= FREE_APP_LIMIT` and `isProUser === false`; assert the handler sets `upsellModalOpen = true` and does not open the add-app dialog
    - **Validates: Requirements 4.1**

- [ ] 7. Checkpoint - Verify Command Center integration
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Create FeedUpgradePrompt component
  - [ ] 8.1 Create `src/components/dashboard/FeedUpgradePrompt.tsx`
    - Mark with `"use client"`
    - Accept `{ hiddenCount: number }` as props
    - Render a visually distinct `Paper` banner with message: "You have {hiddenCount} more review{s} — upgrade to Pro to see them all."
    - Include a CTA `LoadingButton` that calls `POST /api/subscription/checkout` and redirects (same checkout flow as UpsellModal)
    - Handle loading and error states
    - _Requirements: 6.1, 6.2, 6.3_

  - [ ]* 8.2 Write unit tests for FeedUpgradePrompt
    - Create `src/components/dashboard/__tests__/FeedUpgradePrompt.test.tsx`
    - Test that the component renders the correct hidden count message
    - Test that the upgrade button triggers the checkout flow
    - Test singular vs plural "review" text
    - _Requirements: 6.1, 6.2, 6.3_

- [ ] 9. Integrate plan gating into FeedTab
  - [ ] 9.1 Modify `src/components/dashboard/FeedTab.tsx` to apply review limit and show upgrade prompt
    - Import `useIsPro` from `@/lib/hooks/useIsPro`, `applyReviewLimit`, `shouldShowUpgradePrompt`, `shouldShowLoadMore` from `@/lib/utils/planUtils`, and `FeedUpgradePrompt` from `./FeedUpgradePrompt`
    - Add `const isProUser = useIsPro()`
    - After reviews are loaded, compute `const { visibleReviews, hiddenCount } = applyReviewLimit(reviews, totalCount, isProUser)`
    - Replace `reviews` with `visibleReviews` in the render loop (both standard and virtualized paths)
    - Gate the "Load More Reviews" button with `shouldShowLoadMore(isProUser, hasMore, visibleReviews.length)` instead of just `hasMore`
    - Render `<FeedUpgradePrompt hiddenCount={hiddenCount} />` after the last review card when `shouldShowUpgradePrompt(isProUser, totalCount)` is true
    - Default to Free restrictions if subscription context is missing (already handled by `useIsPro` returning `false`)
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.4, 6.5, 7.1, 7.2, 8.3_

  - [ ]* 9.2 Write unit tests for FeedTab plan gating
    - Create `src/components/dashboard/__tests__/FeedTab.planGating.test.tsx`
    - Test that free-plan users see at most 5 reviews
    - Test that pro-plan users see all reviews with Load More button
    - Test that the upgrade prompt appears for free users with more than 5 reviews
    - Test that the upgrade prompt does not appear for pro users
    - Test that Load More is hidden for free users at the 5-review limit
    - _Requirements: 5.1, 5.2, 6.1, 6.5, 7.1, 7.2_

- [ ] 10. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate the 12 universal correctness properties from the design document using fast-check
- Unit tests validate specific examples and edge cases
- The design uses TypeScript throughout — all implementation tasks use TypeScript
- No database schema changes are needed; all gating is applied at the application layer
- The fail-closed principle is enforced everywhere: unknown subscription state defaults to Free plan
