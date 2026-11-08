# Requirements Document

## Introduction

This feature adds a Pro subscription tier to ReviewQuest, allowing users to upgrade to a $7/month plan via Lemon Squeezy. The subscription lifecycle (checkout, activation, renewal, cancellation, expiration) is managed through Lemon Squeezy's hosted checkout and webhook system. Subscription state is persisted in a dedicated Subscription collection in MongoDB, linked to users via a `uid` foreign key, and displayed in the Command Center page.

## Glossary

- **Checkout_Service**: The client-side module responsible for initiating a Lemon Squeezy hosted checkout session for the authenticated user.
- **Webhook_Endpoint**: The Next.js API route (`/api/webhooks/lemonsqueezy`) that receives and processes Lemon Squeezy webhook events.
- **Subscription_Manager**: The server-side service responsible for reading and writing Subscription_Documents in the Subscription collection in MongoDB.
- **Command_Center_UI**: The command center page and its components that display subscription status and provide the checkout button.
- **User_Document**: The MongoDB document (Mongoose model) representing a ReviewQuest user. Does not contain subscription data.
- **Subscription_Document**: A MongoDB document in the dedicated Subscription collection containing fields: `uid` (String, foreign key referencing User_Document), `lemonSqueezyCustomerId`, `lemonSqueezySubscriptionId`, `variantId`, `status`, `subscribedAt`, `renewsAt`, `expiresAt`, and `cancelledAt`.
- **Subscription_Collection**: The dedicated MongoDB collection that stores Subscription_Documents, separate from the User collection.
- **Lemon_Squeezy**: The third-party payment platform used to process Pro subscription payments.
- **Webhook_Signature**: The HMAC-SHA256 signature included in Lemon Squeezy webhook requests, used to verify authenticity.
- **Subscription_Type**: The client-side TypeScript type representing subscription data, defined separately from the User type.

## Requirements

### Requirement 1: Subscription Data Model in Separate Collection

**User Story:** As a developer, I want subscription data stored in a dedicated MongoDB collection with a user ID foreign key, so that subscription concerns are decoupled from the User model.

#### Acceptance Criteria

1. THE Subscription_Collection SHALL store Subscription_Documents with the fields: `uid` (String, required, indexed, foreign key referencing User_Document), `lemonSqueezyCustomerId` (String), `lemonSqueezySubscriptionId` (String), `variantId` (String), `status` (String, one of "active", "cancelled", "expired", "past_due", "paused", "unpaid"), `subscribedAt` (Date), `renewsAt` (Date), `expiresAt` (Date), and `cancelledAt` (Date).
2. WHEN no Subscription_Document exists for a given `uid`, THE Subscription_Manager SHALL treat the user as having no active subscription.
3. THE Subscription_Manager SHALL provide a function to fetch the Subscription_Document for a given `uid` from the Subscription_Collection.
4. THE Subscription_Manager SHALL provide a function to format a Subscription_Document into a serializable object for client consumption.
5. THE client-side codebase SHALL define a `Subscription_Type` as a standalone TypeScript type, separate from the User type, containing optional fields matching the Subscription_Document shape.
6. WHEN loading dashboard data, THE server SHALL fetch the Subscription_Document for the authenticated user from the Subscription_Collection and pass it to the client alongside the user object.

### Requirement 2: Lemon Squeezy Checkout Initiation

**User Story:** As a user, I want to click a button in the Command Center to start a Pro subscription checkout, so that I can upgrade my account.

#### Acceptance Criteria

1. WHEN an authenticated user without an active subscription visits the Command_Center_UI, THE Command_Center_UI SHALL display a "Subscribe to Pro" section with the subscription price ($7/month) and a checkout button.
2. WHEN the user clicks the checkout button, THE Checkout_Service SHALL redirect the user to a Lemon Squeezy hosted checkout URL that includes the user's `uid` as custom data and the user's email as the prefilled email.
3. WHILE the checkout redirect is in progress, THE Command_Center_UI SHALL display a loading indicator on the checkout button.
4. IF the Lemon Squeezy checkout URL cannot be generated, THEN THE Checkout_Service SHALL display an error message to the user via a toast notification.
5. THE Checkout_Service SHALL use the `@lemonsqueezy/lemonsqueezy.js` SDK to create the checkout session.

### Requirement 3: Webhook Event Processing

**User Story:** As a developer, I want a webhook endpoint that processes Lemon Squeezy events, so that subscription state stays synchronized with the payment provider.

#### Acceptance Criteria

1. THE Webhook_Endpoint SHALL accept POST requests at the path `/api/webhooks/lemonsqueezy`.
2. WHEN a webhook request is received, THE Webhook_Endpoint SHALL verify the Webhook_Signature using the `LEMONSQUEEZY_WEBHOOK_SECRET` environment variable before processing the payload.
3. IF the Webhook_Signature verification fails, THEN THE Webhook_Endpoint SHALL respond with HTTP status 401 and discard the request.
4. WHEN a `subscription_created` event is received with a valid signature, THE Webhook_Endpoint SHALL create a new Subscription_Document in the Subscription_Collection with the `uid` from the custom data, setting `status` to "active", `subscribedAt` to the current timestamp, and populating `lemonSqueezyCustomerId`, `lemonSqueezySubscriptionId`, `variantId`, and `renewsAt` from the event payload.
5. WHEN a `subscription_updated` event is received with a valid signature, THE Webhook_Endpoint SHALL update the `status`, `renewsAt`, `expiresAt`, and `cancelledAt` fields on the matching Subscription_Document in the Subscription_Collection based on the event payload.
6. WHEN a `subscription_expired` event is received with a valid signature, THE Webhook_Endpoint SHALL set the `status` to "expired" and update `expiresAt` on the matching Subscription_Document in the Subscription_Collection.
7. WHEN a `subscription_cancelled` event is received with a valid signature, THE Webhook_Endpoint SHALL set the `status` to "cancelled" and record the `cancelledAt` timestamp on the matching Subscription_Document in the Subscription_Collection.
8. WHEN a webhook event contains an unrecognized event type, THE Webhook_Endpoint SHALL respond with HTTP status 200 and take no further action.
9. IF no User_Document exists for the `uid` in the custom data, THEN THE Webhook_Endpoint SHALL respond with HTTP status 200 and log a warning.

### Requirement 4: Subscription Status Display

**User Story:** As a user, I want to see my current subscription status in the Command Center, so that I know whether my Pro plan is active.

#### Acceptance Criteria

1. WHEN loading the Command_Center_UI, THE server SHALL fetch the Subscription_Document from the Subscription_Collection for the authenticated user's `uid` and provide it to the Command_Center_UI.
2. WHILE the user has an active subscription (`status` is "active"), THE Command_Center_UI SHALL display a "Pro" badge, the subscribed-since date, and the next renewal date.
3. WHILE the user has a cancelled subscription that has not yet expired, THE Command_Center_UI SHALL display a notice indicating the subscription is cancelled and show the expiration date.
4. WHILE the user has an expired subscription or no Subscription_Document exists, THE Command_Center_UI SHALL display the "Subscribe to Pro" section with the checkout button.
5. WHILE the user has a subscription with `status` "past_due", THE Command_Center_UI SHALL display a warning indicating a payment issue and prompt the user to update payment details via a link to the Lemon Squeezy customer portal.
6. THE Command_Center_UI SHALL render subscription status information within a visually distinct Paper/Card section, consistent with the existing Command Center layout style.

### Requirement 5: Environment Configuration

**User Story:** As a developer, I want all Lemon Squeezy credentials stored in environment variables, so that secrets are not hardcoded in the codebase.

#### Acceptance Criteria

1. THE Checkout_Service and Webhook_Endpoint SHALL read the following environment variables: `LEMONSQUEEZY_API_KEY`, `LEMONSQUEEZY_STORE_ID`, `LEMONSQUEEZY_WEBHOOK_SECRET`, `LEMONSQUEEZY_VARIANT_ID`.
2. IF any required environment variable is missing at server startup or request time, THEN THE Checkout_Service or Webhook_Endpoint SHALL log an error and return an appropriate error response rather than throwing an unhandled exception.

### Requirement 6: Checkout API Route

**User Story:** As a developer, I want a server-side API route that creates Lemon Squeezy checkout sessions, so that the API key is never exposed to the client.

#### Acceptance Criteria

1. THE Checkout_Service SHALL expose a POST endpoint at `/api/subscription/checkout` that accepts requests from authenticated users only.
2. WHEN an authenticated user calls the checkout endpoint, THE Checkout_Service SHALL use the Lemon Squeezy SDK server-side to create a checkout object and return the checkout URL in the response.
3. THE Checkout_Service SHALL pass the authenticated user's `uid` as custom data and the user's `email` as the prefilled customer email to the Lemon Squeezy checkout creation call.
4. IF a Subscription_Document with `status` "active" exists in the Subscription_Collection for the authenticated user's `uid`, THEN THE Checkout_Service SHALL respond with HTTP status 400 and a message indicating the user is already subscribed.
5. WHEN the checkout endpoint is called without a valid session cookie, THE Checkout_Service SHALL respond with HTTP status 401.
