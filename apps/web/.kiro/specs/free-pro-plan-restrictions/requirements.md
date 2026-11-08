# Requirements Document

## Introduction

ReviewQuest currently offers a single tier of access. This feature introduces Free vs Pro plan restrictions to gate certain capabilities behind a paid subscription. Two areas are affected:

1. **App tracking limit** — Free users may track only 1 app; Pro users may track up to 50. Users who already have more than 1 app on the free plan will have their list silently capped to the first app. Attempting to add a new app on the free plan opens a subscription upsell modal instead of the add-app dialog.

2. **Review feed limit** — Free users see only the 5 most recent reviews on the feed page, with a prompt to upgrade for full access. Pro users see all reviews with normal pagination.

The subscription system (LemonSqueezy, `/api/subscription/status`, `SubscriptionProvider`) already exists and will be the source of truth for plan status.

---

## Glossary

- **Dashboard**: The authenticated area of ReviewQuest at `/dashboard`.
- **Feed**: The review feed page at `/dashboard/feed`, rendered by `FeedTab`.
- **Command Center**: The settings/configuration page at `/dashboard/command-center`, rendered by `CommandCenterTab`.
- **Free Plan**: A user whose subscription status is `null`, `expired`, or any non-active, non-cancelled-but-valid status.
- **Pro Plan**: A user whose subscription status is `active`, or `cancelled` with an `expiresAt` date still in the future.
- **Plan_Gate**: The system component responsible for evaluating a user's plan and enforcing limits.
- **Upsell_Modal**: A modal dialog shown to free-plan users when they attempt an action restricted to Pro.
- **App_Limit**: The maximum number of tracked apps allowed per plan (1 for Free, 50 for Pro).
- **Review_Limit**: The maximum number of reviews displayed on the feed for free-plan users (5).
- **SubscriptionProvider**: The existing React context that exposes the current user's subscription data to client components.
- **CommandCenterTab**: The existing component that renders the tracked apps list and the "Add New App" button.
- **FeedTab**: The existing component that renders the review feed.

---

## Requirements

### Requirement 1: Determine Effective Plan Status

**User Story:** As the system, I want a single, consistent way to determine whether a user is on the Free or Pro plan, so that all plan-gating logic uses the same source of truth.

#### Acceptance Criteria

1. THE Plan_Gate SHALL classify a user as Pro WHEN the subscription status is `active`.
2. THE Plan_Gate SHALL classify a user as Pro WHEN the subscription status is `cancelled` AND the subscription `expiresAt` date is in the future.
3. THE Plan_Gate SHALL classify a user as Free WHEN the subscription status is `null`, `expired`, `past_due`, `paused`, or `unpaid`.
4. THE Plan_Gate SHALL classify a user as Free WHEN no subscription record exists for the user.

---

### Requirement 2: Enforce App Limit on the Server

**User Story:** As a product owner, I want the app limit to be enforced server-side, so that free-plan users cannot bypass the UI restriction.

#### Acceptance Criteria

1. WHEN a free-plan user submits a request to add a new app AND the user already has 1 or more tracked apps, THE Plan_Gate SHALL reject the request with an HTTP 403 response and an error message indicating the free-plan app limit has been reached.
2. WHEN a pro-plan user submits a request to add a new app AND the user already has 50 or more tracked apps, THE Plan_Gate SHALL reject the request with an HTTP 403 response and an error message indicating the pro-plan app limit has been reached.
3. WHEN a free-plan user submits a request to add a new app AND the user has 0 tracked apps, THE Plan_Gate SHALL allow the request to proceed normally.
4. WHEN a pro-plan user submits a request to add a new app AND the user has fewer than 50 tracked apps, THE Plan_Gate SHALL allow the request to proceed normally.

---

### Requirement 3: Cap Displayed Apps for Free-Plan Users

**User Story:** As a free-plan user who already has more than 1 app tracked, I want the dashboard to load gracefully, so that I am not shown an error or broken state.

#### Acceptance Criteria

1. WHEN the Dashboard loads for a free-plan user AND the user has more than 1 tracked app in the database, THE Dashboard SHALL display only the first 1 app in all UI surfaces (Command Center app list, feed filters, review attribution).
2. WHEN the Dashboard loads for a pro-plan user, THE Dashboard SHALL display all tracked apps up to the 50-app limit.
3. THE Dashboard SHALL NOT delete or modify the user's app records in the database when applying the display cap.

---

### Requirement 4: Show Upsell Modal When Free-Plan User Clicks "Add New App"

**User Story:** As a free-plan user who has already reached the app limit, I want to see a clear upgrade prompt when I try to add another app, so that I understand why I cannot proceed and how to unlock the feature.

#### Acceptance Criteria

1. WHEN a free-plan user clicks "Add New App" AND the user already has 1 or more tracked apps (after applying the display cap), THE CommandCenterTab SHALL display the Upsell_Modal instead of the add-app dialog.
2. THE Upsell_Modal SHALL display a message explaining that the free plan is limited to 1 app.
3. THE Upsell_Modal SHALL display a call-to-action button that initiates the Pro subscription checkout flow (equivalent to the existing checkout button in `SubscriptionSection`).
4. THE Upsell_Modal SHALL display a secondary action to dismiss the modal without navigating away.
5. WHEN a free-plan user clicks "Add New App" AND the user has 0 tracked apps, THE CommandCenterTab SHALL display the normal add-app dialog.

---

### Requirement 5: Limit Reviews Displayed on the Feed for Free-Plan Users

**User Story:** As a product owner, I want free-plan users to see only the 5 most recent reviews, so that there is a meaningful incentive to upgrade to Pro.

#### Acceptance Criteria

1. WHEN the Feed loads for a free-plan user, THE FeedTab SHALL display a maximum of 5 reviews.
2. WHEN the Feed loads for a pro-plan user, THE FeedTab SHALL display reviews with normal pagination and no artificial limit.
3. WHEN the Feed loads for a free-plan user AND the user has more than 5 reviews available, THE FeedTab SHALL display the 5 most recent reviews ordered by date descending.
4. WHEN the Feed loads for a free-plan user AND the user has 5 or fewer reviews available, THE FeedTab SHALL display all available reviews without restriction.

---

### Requirement 6: Show Upgrade Prompt Below the Review Limit on the Feed

**User Story:** As a free-plan user who has reached the 5-review limit, I want to see a clear prompt to upgrade, so that I know more reviews are available and how to access them.

#### Acceptance Criteria

1. WHEN the Feed displays the review limit for a free-plan user AND the total available review count exceeds 5, THE FeedTab SHALL display an upgrade prompt below the last visible review card.
2. THE upgrade prompt SHALL state the number of additional reviews that are hidden (total available minus 5).
3. THE upgrade prompt SHALL contain a call-to-action button that initiates the Pro subscription checkout flow.
4. WHEN the total available review count is 5 or fewer for a free-plan user, THE FeedTab SHALL NOT display the upgrade prompt.
5. WHEN the Feed loads for a pro-plan user, THE FeedTab SHALL NOT display the upgrade prompt.

---

### Requirement 7: Hide "Load More" Button for Free-Plan Users at the Review Limit

**User Story:** As a free-plan user, I want the UI to be consistent with my plan restrictions, so that I am not shown controls that do not work for my plan.

#### Acceptance Criteria

1. WHILE a free-plan user is viewing the feed AND the displayed review count has reached the 5-review limit, THE FeedTab SHALL NOT display the "Load More Reviews" button.
2. WHILE a pro-plan user is viewing the feed AND more reviews are available, THE FeedTab SHALL display the "Load More Reviews" button as normal.

---

### Requirement 8: Error Handling for Plan Enforcement

**User Story:** As a user, I want the application to handle plan-enforcement errors gracefully, so that I am never left in a broken or confusing state.

#### Acceptance Criteria

1. IF the subscription status API returns an error during Dashboard load, THEN THE Plan_Gate SHALL default to Free plan restrictions to prevent unintended access.
2. IF the app-add server action is rejected due to a plan limit, THEN THE CommandCenterTab SHALL display the error message returned by the server within the add-app dialog or as a toast notification.
3. IF the review limit cannot be determined due to a missing subscription context, THEN THE FeedTab SHALL default to applying the 5-review Free plan limit.
