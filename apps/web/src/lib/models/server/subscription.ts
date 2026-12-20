import "server-only";
import mongoose from "mongoose";
import type { Subscription } from "@/lib/models/client/subscription";

const Schema = mongoose.Schema;

export const SubscriptionSchema = new Schema({
  uid: { type: String, required: true, index: true },
  proOverride: { type: Boolean, default: false },
  lemonSqueezyCustomerId: { type: String },
  lemonSqueezySubscriptionId: { type: String, index: true },
  variantId: { type: String },
  status: {
    type: String,
    enum: ["active", "cancelled", "expired", "past_due", "paused", "unpaid"],
  },
  providerUpdatedAt: { type: Date },
  providerStateRank: { type: Number },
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

export type SubscriptionDocument = {
  _id?: any;
  uid: string;
  proOverride?: boolean;
  lemonSqueezyCustomerId?: string;
  lemonSqueezySubscriptionId?: string;
  variantId?: string;
  status?: "active" | "cancelled" | "expired" | "past_due" | "paused" | "unpaid";
  providerUpdatedAt?: Date;
  providerStateRank?: number;
  subscribedAt?: Date;
  renewsAt?: Date;
  expiresAt?: Date;
  cancelledAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
};

/**
 * Converts a Mongoose Subscription document to a plain, serializable
 * client-side Subscription type. All Date fields are serialized to ISO 8601
 * strings; missing optional fields are omitted gracefully.
 */
export const formatSubscription = (doc: any): Subscription => {
  const obj = doc.toObject ? doc.toObject() : doc;
  return {
    uid: obj.uid,
    proOverride: obj.proOverride === true,
    ...(obj.lemonSqueezyCustomerId !== undefined && {
      lemonSqueezyCustomerId: obj.lemonSqueezyCustomerId,
    }),
    ...(obj.lemonSqueezySubscriptionId !== undefined && {
      lemonSqueezySubscriptionId: obj.lemonSqueezySubscriptionId,
    }),
    ...(obj.variantId !== undefined && { variantId: obj.variantId }),
    ...(obj.status !== undefined && { status: obj.status }),
    ...(obj.subscribedAt instanceof Date && {
      subscribedAt: obj.subscribedAt.toISOString(),
    }),
    ...(obj.renewsAt instanceof Date && {
      renewsAt: obj.renewsAt.toISOString(),
    }),
    ...(obj.expiresAt instanceof Date && {
      expiresAt: obj.expiresAt.toISOString(),
    }),
    ...(obj.cancelledAt instanceof Date && {
      cancelledAt: obj.cancelledAt.toISOString(),
    }),
  };
};

export default mongoose.models.Subscription ||
  mongoose.model("Subscription", SubscriptionSchema);
