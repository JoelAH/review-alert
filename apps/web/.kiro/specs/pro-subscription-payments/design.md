# Design Document: Pro Subscription Payments

## Overview

This feature adds a Pro subscription tier to ReviewQuest at $7/month, powered by Lemon Squeezy. The integration covers the full subscription lifecycle: checkout initiation, webhook-driven state synchronization, and status display in the Command Center.

The design follows the existing project conventions: server-side logic lives in `src/lib/`, API routes in `src/app/api/`, and UI components in `src/components/dashboard/`. Subscription data is stored in a dedicated MongoDB collection, decoupled from the User model, and linked via a `uid` foreign key.

**Key research findings (Lemon Squeezy SDK):**
- The `@lemonsqueezy/lemonsqueezy.js` SDK exposes `lemonSqueezySetup({ apiKey })` for initialization and `createCheckout(storeId, variantId, newCheckout)` for generating checkout URLs. The checkout URL is found at `data.data.attributes.url` in the response.
- Custom data (e.g. `uid`) is passed via `checkoutData.custom` and arrives in webhook payloads as `meta.custom_data`.
- Webhook signature verification uses the `X-Signature` header (HMAC-SHA256 of the raw request body with the webhook secret), verified with `crypto.timingSafeEqual` to prevent timing attacks.
- Webhook payloads follow the shape: `{ meta: { event_name, custom_data }, data: { type, id, attributes: { status, customer_id, variant_id, renews_at, ends_at, cancelled, ... } } }`.
- The `subscription_cancelled` event sets `cancelled: true` and populates `ends_at` (the date access expires). The `subscription_expired` event fires when `ends_at` is reached.

---

## Architecture

The feature is composed of four layers that interact as follows:

```mermaid
flowchart TD
    A[Command Center UI\nSubscriptionSection] -->|POST /api/subscription/checkout| B[Checkout API Route]
    B -->|createCheckout SDK call| C[Lemon Squeezy API]
    C -->|Hosted checkout redirect| D[User Browser]
    C -->|Webhook POST| E[Webhook API Route\n/api/webhooks/lemonsqueezy]
    E -->|upsertSubscription| F[Subscription DB Layer]
    F -->|Mongoose| G[(MongoDB\nSubscription Collection)]
    H[Dashboard Layout\nServer Component] -->|getSubscriptionByUid| F
    H -->|SubscriptionProvider| A
```

**Data flow for checkout:**
1. User clicks "Subscribe to Pro" in the Command Center.
2. The client POSTs to `/api/subscription/checkout`.
3. The route verifies auth via `checkAuth()`, checks for an existing active subscription, then calls the Lemon Squeezy SDK to create a checkout session.
4. The checkout URL is returned to the client, which redirects the user.

**Data flow for webhook:**
1. Lemon Squeezy POSTs a signed event to `/api/webhooks/lemonsqueezy`.
2. The route verifies the HMAC-SHA256 signature.
3. Based on `meta.event_name`, the route upserts the Subscription document in MongoDB.

**Data flow for display:**
1. The dashboard layout server component fetches both the user and their subscription document.
2. Both are passed to client context providers.
3. `SubscriptionSection` reads subscription state from context and renders the appropriate UI.

---

## Components and Interfaces

### New Files

| File | Purpose |
|------|---------|
| `src/lib/models/server/subscription.ts` | Mongoose schema + `formatSubscription()` |
| `src/lib/models/client/subscription.ts` | Client-side `Subscription` TypeScript type |
| `src/lib/db/subscription.ts` | DB service: `getSubscriptionByUid`, `upsertSubscription` |
| `src/components/dashboard/SubscriptionProvider.tsx` | React context for subscription state |
| `src/components/dashboard/SubscriptionSection.tsx` | UI component rendered in CommandCenterTab |
| `src/app/api/subscription/checkout/route.ts` | POST endpoint for checkout creation |
| `src/app/api/webhooks/lemonsqueezy/route.ts` | POST endpoint for webhook processing |

### Modified Files

| File | Change |
|------|--------|
| `src/app/dashboard/layout.tsx` | Fetch subscription + wrap children in `SubscriptionProvider` |
| `src/components/dashboard/CommandCenterTab.tsx` | Render `<SubscriptionSection />` |

### Interface Contracts

**Checkout API — POST `/api/subscription/checkout`**

Request: authenticated (session cookie), no body required.

Response (success):
```json
{ "url": "https://my-store.lemonsqueezy.com/checkout/buy/..." }
```

Response (already subscribed):
```json
{ "error": "You already have an active subscription." }
```
HTTP 400.

Response (unauthenticated): HTTP 401.

**Webhook API — POST `/api/webhooks/lemonsqueezy`**

Request: raw JSON body + `X-Signature` header.

Response: HTTP 200 `"OK"` on success or unrecognized event.
Response: HTTP 401 on signature failure.

**SubscriptionProvider context value:**
```typescript
Subscription | null
```

---

## Data Models

### Server Model — `src/lib/models/server/subscription.ts`

```typescript
import "server-only";
import mongoose from "mongoose";

const SubscriptionSchema = new mongoose.Schema({
  uid: { type: String, required: true, index: true },
  lemonSqueezyCustomerId: { type: String },
  lemonSqueezySubscriptionId: { type: String, index: true },
  variantId: { type: String },
  status: {
    type: String,
    enum: ["active", "cancelled", "expired", "past_due", "paused", "unpaid"],
  },
  subscribedAt: { type: Date },
  renewsAt: { type: Date },
  expiresAt: { type: Date },
  cancelledAt: { type: Date },
  createdAt: { type: Date, default: () => new Date() },
  updatedAt: { type: Date, default: () => new Date() },
});

SubscriptionSchema.pre("save", function (next) {
  this.updatedAt = new Date();
  next();
});

export type SubscriptionDocument = {
  _id?: any;
  uid: string;
  lemonSqueezyCustomerId?: string;
  lemonSqueezySubscriptionId?: string;
  variantId?: string;
  status?: "active" | "cancelled" | "expired" | "past_due" | "paused" | "unpaid";
  subscribedAt?: Date;
  renewsAt?: Date;
  expiresAt?: Date;
  cancelledAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
};

export const formatSubscription = (doc: any): import("@/lib/models/client/subscription").Subscription => {
  const obj = doc.toObject ? doc.toObject() : doc;
  return {
    uid: obj.uid,
    lemonSqueezyCustomerId: obj.lemonSqueezyCustomerId,
    lemonSqueezySubscriptionId: obj.lemonSqueezySubscriptionId,
    variantId: obj.variantId,
    status: obj.status,
    subscribedAt: obj.subscribedAt?.toISOString(),
    renewsAt: obj.renewsAt?.toISOString(),
    expiresAt: obj.expiresAt?.toISOString(),
    cancelledAt: obj.cancelledAt?.toISOString(),
  };
};

export default mongoose.models.Subscription ||
  mongoose.model("Subscription", SubscriptionSchema);
```

### Client Type — `src/lib/models/client/subscription.ts`

```typescript
export type SubscriptionStatus =
  | "active"
  | "cancelled"
  | "expired"
  | "past_due"
  | "paused"
  | "unpaid";

export type Subscription = {
  uid: string;
  lemonSqueezyCustomerId?: string;
  lemonSqueezySubscriptionId?: string;
  variantId?: string;
  status?: SubscriptionStatus;
  subscribedAt?: string;   // ISO 8601
  renewsAt?: string;       // ISO 8601
  expiresAt?: string;      // ISO 8601
  cancelledAt?: string;    // ISO 8601
};
```

The `Subscription` type is intentionally standalone — it is not embedded in the `User` type. This keeps subscription concerns decoupled from user identity.

### DB Service — `src/lib/db/subscription.ts`

```typescript
import SubscriptionModel from "@/lib/models/server/subscription";

export const getSubscriptionByUid = async (uid: string) => {
  return await SubscriptionModel.findOne({ uid });
};

export const upsertSubscription = async (uid: string, data: Partial<SubscriptionDocument>) => {
  return await SubscriptionModel.findOneAndUpdate(
    { uid },
    { $set: { ...data, updatedAt: new Date() } },
    { upsert: true, new: true }
  );
};
```

### Webhook Payload Shape (Lemon Squeezy)

The webhook body follows this structure for subscription events:

```typescript
type LemonSqueezyWebhookPayload = {
  meta: {
    event_name:
      | "subscription_created"
      | "subscription_updated"
      | "subscription_cancelled"
      | "subscription_expired"
      | string;
    custom_data?: {
      uid?: string;   // passed during checkout creation
      [key: string]: any;
    };
  };
  data: {
    type: "subscriptions";
    id: string;  // lemonSqueezySubscriptionId
    attributes: {
      status: string;
      customer_id: number;
      variant_id: number;
      renews_at: string | null;
      ends_at: string | null;
      cancelled: boolean;
      urls: {
        update_payment_method: string;
        customer_portal: string;
      };
      created_at: string;
      updated_at: string;
    };
  };
};
```

Key mapping from webhook attributes to `Subscription_Document`:
- `data.id` → `lemonSqueezySubscriptionId`
- `data.attributes.customer_id` → `lemonSqueezyCustomerId`
- `data.attributes.variant_id` → `variantId`
- `data.attributes.status` → `status`
- `data.attributes.renews_at` → `renewsAt`
- `data.attributes.ends_at` → `expiresAt` (for cancelled/expired events)
- `meta.custom_data.uid` → `uid` (foreign key to User)

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Webhook signature rejection

*For any* webhook request body and any signing secret, if the `X-Signature` header does not match the HMAC-SHA256 of the raw body with that secret, the verification function SHALL return false (reject the request).

**Validates: Requirements 3.2, 3.3**

### Property 2: Tampered payload always rejected

*For any* valid signed webhook payload, modifying any byte of the body before verification SHALL cause signature verification to fail.

**Validates: Requirements 3.2, 3.3**

### Property 3: Active subscription blocks checkout

*For any* user whose Subscription_Document has `status` equal to "active", calling the checkout endpoint SHALL return HTTP 400 and not create a new checkout session.

**Validates: Requirements 6.4**

### Property 4: Subscription status display invariant

*For any* Subscription_Document with a given `status`, the `SubscriptionSection` component SHALL render the UI variant that corresponds exactly to that status (active → Pro badge; cancelled → cancellation notice; past_due → payment warning; expired/null → subscribe button).

**Validates: Requirements 4.2, 4.3, 4.4, 4.5**

### Property 5: Webhook upsert idempotence

*For any* valid webhook payload processed twice in succession (e.g. due to Lemon Squeezy retry), the resulting Subscription_Document in MongoDB SHALL be identical after the second processing as after the first — no duplicate documents, no data corruption.

**Validates: Requirements 3.4, 3.5, 3.6, 3.7**

### Property 6: Custom data round-trip

*For any* `uid` passed as `checkoutData.custom.uid` during checkout creation, the `subscription_created` webhook payload SHALL contain that same `uid` in `meta.custom_data.uid`, and the resulting Subscription_Document SHALL have `uid` equal to the original value.

**Validates: Requirements 6.3, 3.4**

---

## Error Handling

### Missing Environment Variables

Both the checkout route and webhook route check for required environment variables at request time. If any are missing, they log a descriptive error and return an appropriate HTTP error response rather than throwing an unhandled exception.

```typescript
const apiKey = process.env.LEMONSQUEEZY_API_KEY;
if (!apiKey) {
  console.error("[checkout] LEMONSQUEEZY_API_KEY is not set");
  return NextResponse.json({ error: "Service misconfigured" }, { status: 500 });
}
```

### Checkout Route Error Handling

| Condition | Response |
|-----------|----------|
| No session cookie | 401 Unauthorized |
| Active subscription exists | 400 Bad Request + message |
| Missing env vars | 500 Internal Server Error |
| Lemon Squeezy SDK error | 500 Internal Server Error + toast on client |

### Webhook Route Error Handling

| Condition | Response |
|-----------|----------|
| Missing `LEMONSQUEEZY_WEBHOOK_SECRET` | 400 Bad Request |
| Invalid/missing `X-Signature` | 401 Unauthorized |
| Unrecognized event type | 200 OK (no-op) |
| Missing `uid` in custom data | 200 OK + warning log |
| No User_Document for `uid` | 200 OK + warning log |
| DB write failure | 500 Internal Server Error |

The webhook route always returns 200 for business-logic non-errors (unrecognized events, missing user) to prevent Lemon Squeezy from retrying indefinitely. Infrastructure errors (DB failures) return 500 to trigger retries.

### Client-Side Error Handling

The `SubscriptionSection` component uses `react-toastify` (already in the project) to display error toasts when the checkout API call fails. A loading state on the button prevents double-submission.

---

## Testing Strategy

### Unit Tests

Unit tests cover specific examples and edge cases for pure logic:

- `formatSubscription()` correctly serializes all date fields to ISO strings
- `formatSubscription()` handles missing optional fields gracefully
- Webhook signature verification returns false for empty body, empty signature, and mismatched signatures
- Checkout route returns 400 when subscription status is "active"
- Checkout route returns 401 when no session cookie is present
- `SubscriptionSection` renders the correct UI for each status value

### Property-Based Tests

Property-based testing is appropriate here because:
- Webhook signature verification is a pure cryptographic function with a large input space (any byte sequence)
- Subscription status display logic is a pure mapping function
- Upsert idempotence is a universal invariant across all possible payloads

**Library:** `fast-check` (to be installed as a dev dependency)

**Configuration:** Minimum 100 iterations per property test.

**Tag format:** `// Feature: pro-subscription-payments, Property {N}: {property_text}`

Property test implementations:

**Property 1 & 2 — Signature verification:**
```typescript
// Feature: pro-subscription-payments, Property 1: webhook signature rejection
// Feature: pro-subscription-payments, Property 2: tampered payload always rejected
fc.property(
  fc.string(), fc.string(), fc.string(),
  (body, secret, tamperedBody) => {
    const sig = computeHmac(body, secret);
    expect(verifySignature(body, sig, secret)).toBe(true);
    fc.pre(tamperedBody !== body);
    expect(verifySignature(tamperedBody, sig, secret)).toBe(false);
  }
)
```

**Property 3 — Active subscription blocks checkout:**
```typescript
// Feature: pro-subscription-payments, Property 3: active subscription blocks checkout
fc.property(
  fc.record({ uid: fc.string(), status: fc.constant("active") }),
  async (subscription) => {
    // mock getSubscriptionByUid to return active subscription
    const response = await callCheckoutRoute(subscription.uid);
    expect(response.status).toBe(400);
  }
)
```

**Property 4 — Status display invariant:**
```typescript
// Feature: pro-subscription-payments, Property 4: subscription status display invariant
fc.property(
  fc.oneof(
    fc.constant("active"),
    fc.constant("cancelled"),
    fc.constant("past_due"),
    fc.constant("expired"),
    fc.constant(null)
  ),
  (status) => {
    const { container } = render(<SubscriptionSection subscription={status ? { status } : null} />);
    // assert correct UI variant is rendered
  }
)
```

**Property 5 — Upsert idempotence:**
```typescript
// Feature: pro-subscription-payments, Property 5: webhook upsert idempotence
fc.property(
  fc.record({ uid: fc.string(), status: fc.string(), lemonSqueezySubscriptionId: fc.string() }),
  async (payload) => {
    await upsertSubscription(payload.uid, payload);
    await upsertSubscription(payload.uid, payload);
    const docs = await SubscriptionModel.find({ uid: payload.uid });
    expect(docs).toHaveLength(1);
    expect(docs[0].status).toBe(payload.status);
  }
)
```

### Integration Tests

- End-to-end webhook flow: POST a signed `subscription_created` payload to the webhook route and verify the Subscription document is created in a test MongoDB instance
- Checkout route integration: verify the Lemon Squeezy SDK is called with the correct `storeId`, `variantId`, and `checkoutData`

### Test File Locations

Following the project's existing convention of co-located `__tests__` directories:
- `src/app/api/subscription/checkout/__tests__/route.test.ts`
- `src/app/api/webhooks/lemonsqueezy/__tests__/route.test.ts`
- `src/components/dashboard/__tests__/SubscriptionSection.test.tsx`
- `src/lib/db/__tests__/subscription.test.ts`
