import mongoose from 'mongoose';

const Schema = mongoose.Schema;

export const SubscriptionSchema = new Schema({
  proOverride: { type: Boolean, default: false },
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

SubscriptionSchema.pre("save", function() {
  this.updatedAt = new Date();
});

export type SubscriptionStatus =
  | "active"
  | "cancelled"
  | "expired"
  | "past_due"
  | "paused"
  | "unpaid";

export type Subscription = {
  _id?: any;
  uid: string;
  proOverride?: boolean;
  lemonSqueezyCustomerId?: string;
  lemonSqueezySubscriptionId?: string;
  variantId?: string;
  status?: SubscriptionStatus;
  subscribedAt?: Date;
  renewsAt?: Date;
  expiresAt?: Date;
  cancelledAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
};

export const SubscriptionModel = mongoose.model('Subscription', SubscriptionSchema);
