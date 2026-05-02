# Implementation Plan: Pro Subscription Payments

## Overview

Implement a Pro subscription tier ($7/month) powered by Lemon Squeezy. The work is ordered from foundational data layer → API routes → UI components → wiring → tests. Each task builds on the previous so there is no orphaned code.

## Tasks

- [ ] 1. Install dependencies
  - Run `npm install @lemonsqueezy/lemonsqueezy.js` to add the Lemon Squeezy SDK as a production dependency
  - Run `npm install --save-dev fast-check` to add the property-based testing library
  - _Requirements: 2.5, 5.1_

- [ ] 2. Create client-side Subscription type
  - [ ] 2.1 Create `src/lib/models/client/subscription.ts`
    - Define and export `SubscriptionStatus` union type: `"active" | "cancelled" | "expired" | "past_due" | "paused" | "unpaid"`
    - Define and export `Subscription` type with all optional fields matching the Subscription_Document shape (`uid`, `lemonSqueezyCustomerId`, `lemonSqueezySubscriptionId`, `variantId`, `status`, `subscribedAt`, `renewsAt`, `expiresAt`, `cancelledAt` — all date fields as ISO 8601 strings)
    - Keep this type standalone — do NOT embed it in the `User` type
    - _Requirements: 1.5_

- [ ] 3. Create server-side Subscription Mongoose model
  - [ ] 3.1 Create `src/lib/models/server/subscription.ts`
    - Add `"server-only"` import at the top
    - Define `SubscriptionSchema` with all fields from Requirement 1.1: `uid` (String, required, indexed), `lemonSqueezyCustomerId`, `lemonSqueezySubscriptionId` (indexed), `variantId`, `status` (enum), `subscribedAt`, `renewsAt`, `expiresAt`, `cancelledAt`, `createdAt`, `updatedAt`
    - Add a `pre("save")` hook that sets `updatedAt = new Date()`
    - Export `SubscriptionDocument` TypeScript type
    - Implement and export `formatSubscription(doc)` that converts a Mongoose document to a plain `Subscription` client type, serializing all `Date` fields to ISO strings and handling missing optional fields gracefully
    - Export the model using the `mongoose.models.Subscription || mongoose.model(...)` pattern (consistent with `src/lib/models/server/user.ts`)
    - _Requirements: 1.1, 1.4_

- [ ] 4. Create Subscription DB service
  - [ ] 4.1 Create `src/lib/db/subscription.ts`
    - Implement and export `getSubscriptionByUid(uid: string)` — calls `SubscriptionModel.findOne({ uid })`
    - Implement and export `upsertSubscription(uid: string, data: Partial<SubscriptionDocument>)` — calls `SubscriptionModel.findOneAndUpdate({ uid }, { $set: { ...data, updatedAt: new Date() } }, { upsert: true, new: true })`
    - _Requirements: 1.2, 1.3_

  - [ ]* 4.2 Write property test for upsert idempotence
    - Create `src/lib/db/__tests__/subscription.test.ts`
    - **Property 5: Webhook upsert idempotence** — for any valid payload processed twice in succession, the resulting Subscription_Document SHALL be identical after the second call as after the first (no duplicate documents, no data corruption)
    - Use `fc.record({ uid: fc.string(), status: fc.string(), lemonSqueezySubscriptionId: fc.string() })` as the arbitrary
    - Tag: `// Feature: pro-subscription-payments, Property 5: webhook upsert idempotence`
    - Also write unit tests for `formatSubscription()`: correct ISO serialization of all date fields, graceful handling of missing optional fields
    - **Validates: Requirements 1.3, 3.4, 3.5, 3.6, 3.7**

- [ ] 5. Create Checkout API route
  - [ ] 5.1 Create `src/app/api/subscription/checkout/route.ts`
    - Export an async `POST` handler
    - Call `checkAuth()` from `src/lib/services/middleware.ts`; return `NextResponse.json({ error: "Unauthorized" }, { status: 401 })` if no claims are returned
    - Read `LEMONSQUEEZY_API_KEY`, `LEMONSQUEEZY_STORE_ID`, `LEMONSQUEEZY_VARIANT_ID` from `process.env`; return HTTP 500 with a descriptive error if any are missing
    - Call `getSubscriptionByUid(uid)` and return HTTP 400 `{ error: "You already have an active subscription." }` if the document's `status` is `"active"`
    - Call `lemonSqueezySetup({ apiKey })` then `createCheckout(storeId, variantId, { checkoutData: { custom: { uid }, email: userEmail } })`
    - Return `{ url: data.data.attributes.url }` on success; return HTTP 500 on SDK error
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 5.1, 5.2_

  - [ ]* 5.2 Write property test for active subscription blocking checkout
    - Create `src/app/api/subscription/checkout/__tests__/route.test.ts`
    - **Property 3: Active subscription blocks checkout** — for any user whose Subscription_Document has `status` equal to `"active"`, the checkout endpoint SHALL return HTTP 400 and not invoke the Lemon Squeezy SDK
    - Use `fc.record({ uid: fc.uuid(), status: fc.constant("active") })` as the arbitrary
    - Tag: `// Feature: pro-subscription-payments, Property 3: active subscription blocks checkout`
    - Also write unit tests: returns 401 when no session cookie, returns 500 when env vars missing, returns checkout URL on success
    - **Validates: Requirements 6.4, 6.5**

- [ ] 6. Create Webhook API route
  - [ ] 6.1 Create `src/app/api/webhooks/lemonsqueezy/route.ts`
    - Export an async `POST` handler that reads the raw body via `req.text()`
    - Implement a `verifySignature(body: string, signature: string, secret: string): boolean` helper using `crypto.createHmac("sha256", secret).update(body).digest("hex")` and `crypto.timingSafeEqual` for comparison
    - Read `LEMONSQUEEZY_WEBHOOK_SECRET` from `process.env`; return HTTP 400 if missing
    - Verify the `X-Signature` header; return HTTP 401 if verification fails
    - Parse the JSON body and dispatch on `meta.event_name`:
      - `subscription_created`: upsert with `status: "active"`, `subscribedAt: new Date()`, and all fields from `data.attributes` and `meta.custom_data.uid`
      - `subscription_updated`: upsert `status`, `renewsAt`, `expiresAt`, `cancelledAt` from `data.attributes`
      - `subscription_cancelled`: upsert `status: "cancelled"`, `cancelledAt: new Date()`, `expiresAt` from `data.attributes.ends_at`
      - `subscription_expired`: upsert `status: "expired"`, `expiresAt` from `data.attributes.ends_at`
      - Unrecognized events: return HTTP 200 immediately (no-op)
    - If `meta.custom_data.uid` is missing, log a warning and return HTTP 200
    - If no User_Document exists for the `uid`, log a warning and return HTTP 200
    - Return HTTP 200 `"OK"` on success; HTTP 500 on DB write failure
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 5.1, 5.2_

  - [ ]* 6.2 Write property tests for webhook signature verification
    - Create `src/app/api/webhooks/lemonsqueezy/__tests__/route.test.ts`
    - **Property 1: Webhook signature rejection** — for any body, secret, and mismatched signature, `verifySignature` SHALL return false
    - Use `fc.tuple(fc.string(), fc.string(), fc.string())` as the arbitrary; compute a valid HMAC and assert it passes, then assert a different body fails
    - Tag: `// Feature: pro-subscription-payments, Property 1: webhook signature rejection`
    - **Property 2: Tampered payload always rejected** — for any valid signed payload, modifying any byte of the body SHALL cause verification to fail
    - Use `fc.tuple(fc.string({ minLength: 1 }), fc.string())` as the arbitrary; sign the original, then mutate one character and assert failure
    - Tag: `// Feature: pro-subscription-payments, Property 2: tampered payload always rejected`
    - Also write unit tests: returns 401 on bad signature, returns 200 for unrecognized event, returns 200 with warning when uid missing, correct field mapping for each event type
    - **Validates: Requirements 3.2, 3.3**

- [ ] 7. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Create SubscriptionProvider context
  - [ ] 8.1 Create `src/components/dashboard/SubscriptionProvider.tsx`
    - Mark with `"use client"`
    - Create `DashboardSubscriptionContext` with `createContext<Subscription | null>(null)`
    - Export `useSubscription()` hook that calls `useContext(DashboardSubscriptionContext)`
    - Export default `SubscriptionProvider` component that accepts `{ subscription: Subscription | null, children: React.ReactNode }` and wraps children in the context provider
    - Follow the exact same pattern as `src/components/dashboard/DashboardUserProvider.tsx`
    - _Requirements: 1.6_

- [ ] 9. Create SubscriptionSection UI component
  - [ ] 9.1 Create `src/components/dashboard/SubscriptionSection.tsx`
    - Mark with `"use client"`
    - Import `useSubscription` from `SubscriptionProvider` and `toast` from `react-toastify`
    - Implement four display variants based on `subscription.status`:
      - `"active"`: render a Paper section with a "Pro" badge (MUI `Chip` with `color="primary"`), subscribed-since date, and next renewal date — _Requirements: 4.2_
      - `"cancelled"` (with future `expiresAt`): render a notice showing the cancellation and expiration date — _Requirements: 4.3_
      - `"past_due"`: render a warning with a link to the Lemon Squeezy customer portal (`subscription.urls?.update_payment_method`) — _Requirements: 4.5_
      - `null` / `"expired"` / any other: render the "Subscribe to Pro" section with price ($7/month) and a checkout button — _Requirements: 4.4_
    - Implement `handleCheckout`: POST to `/api/subscription/checkout`, set loading state on button, redirect to returned URL on success, call `toast.error(...)` on failure — _Requirements: 2.2, 2.3, 2.4_
    - Wrap the entire section in a MUI `Paper` component consistent with the existing Command Center card style — _Requirements: 4.6_
    - _Requirements: 2.1, 4.1_

  - [ ]* 9.2 Write property test for subscription status display invariant
    - Create `src/components/dashboard/__tests__/SubscriptionSection.test.tsx`
    - **Property 4: Subscription status display invariant** — for any `Subscription` with a given `status`, `SubscriptionSection` SHALL render the UI variant that corresponds exactly to that status
    - Use `fc.oneof(fc.constant("active"), fc.constant("cancelled"), fc.constant("past_due"), fc.constant("expired"), fc.constant(null))` as the arbitrary
    - Tag: `// Feature: pro-subscription-payments, Property 4: subscription status display invariant`
    - Also write unit tests: renders Pro badge for active, renders cancellation notice for cancelled, renders payment warning for past_due, renders subscribe button for null/expired
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.5**

- [ ] 10. Wire subscription into dashboard layout
  - [ ] 10.1 Modify `src/app/dashboard/layout.tsx`
    - Import `getSubscriptionByUid` from `@/lib/db/subscription`
    - Import `formatSubscription` from `@/lib/models/server/subscription`
    - Import `SubscriptionProvider` from `@/components/dashboard/SubscriptionProvider`
    - After the existing `getUser` call, call `getSubscriptionByUid(userClaims?.uid || '')` and format the result with `formatSubscription` (or pass `null` if no document exists)
    - Wrap the existing `DashboardUserProvider` (and its children) with `<SubscriptionProvider subscription={subscription}>` so subscription state is available to all dashboard pages
    - _Requirements: 1.6, 4.1_

- [ ] 11. Render SubscriptionSection in CommandCenterTab
  - [ ] 11.1 Modify `src/components/dashboard/CommandCenterTab.tsx`
    - Import `SubscriptionSection` from `@/components/dashboard/SubscriptionSection`
    - Add `<SubscriptionSection />` as a new `<Grid item xs={12}>` at the top of the existing `<Grid container>` in the return JSX, above the "Notification Email" section
    - No props needed — `SubscriptionSection` reads from context via `useSubscription()`
    - _Requirements: 2.1, 4.6_

- [ ] 12. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties; unit tests validate specific examples and edge cases
- The `verifySignature` helper in the webhook route should be exported so it can be tested in isolation without invoking the full Next.js route handler
- Environment variables required: `LEMONSQUEEZY_API_KEY`, `LEMONSQUEEZY_STORE_ID`, `LEMONSQUEEZY_VARIANT_ID`, `LEMONSQUEEZY_WEBHOOK_SECRET`
