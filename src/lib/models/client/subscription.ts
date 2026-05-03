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
  subscribedAt?: string; // ISO 8601
  renewsAt?: string; // ISO 8601
  expiresAt?: string; // ISO 8601
  cancelledAt?: string; // ISO 8601
};
