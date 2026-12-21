import 'server-only';
import type { SubscriptionDocument } from '@/lib/models/server/subscription';

const events = new Set(['subscription_created', 'subscription_updated', 'subscription_cancelled', 'subscription_expired', 'subscription_resumed', 'subscription_paused', 'subscription_unpaused']);
const ranks = { active: 1, past_due: 2, paused: 3, unpaid: 4, cancelled: 5, expired: 6 } as const;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): string | null => (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)) ? value
  : (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) ? String(value) : null;
function date(value: unknown): Date | null {
  if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const parsed = new Date(value); return Number.isFinite(parsed.getTime()) ? parsed : null;
}
export type SubscriptionEvent = {
  uid: string; subscriptionId: string; customerId: string; version: Date; rank: number; eventName: string;
  patch: Partial<SubscriptionDocument>;
};
export type BillingPolicy = { storeId: string; variantId: string; testMode: boolean };
export function billingPolicy(): BillingPolicy | null {
  const storeId = id(process.env.LEMONSQUEEZY_STORE_ID), variantId = id(process.env.LEMONSQUEEZY_VARIANT_ID);
  const test = process.env.LEMONSQUEEZY_TEST_MODE || 'false';
  if (!storeId || !variantId || !['true', 'false'].includes(test)) return null;
  return { storeId, variantId, testMode: test === 'true' };
}
export function parseSubscriptionEvent(payload: unknown, policy: BillingPolicy): SubscriptionEvent | 'unhandled' | null {
  if (!record(payload) || !record(payload.meta)) return null;
  const name = payload.meta.event_name;
  if (typeof name !== 'string') return null;
  if (!events.has(name)) return 'unhandled';
  if (!record(payload.data) || payload.data.type !== 'subscriptions' || !record(payload.data.attributes) || !record(payload.meta.custom_data)) return null;
  const attributes = payload.data.attributes, uid = payload.meta.custom_data.uid;
  const subscriptionId = id(payload.data.id), customerId = id(attributes.customer_id), version = date(attributes.updated_at), createdAt = date(attributes.created_at);
  if (typeof uid !== 'string' || !/^[^\s\x00-\x1f]{1,128}$/.test(uid) || !subscriptionId || !customerId || !version || !createdAt || version < createdAt) return null;
  if (id(attributes.store_id) !== policy.storeId || id(attributes.variant_id) !== policy.variantId || attributes.test_mode !== policy.testMode ||
      (payload.meta.test_mode !== undefined && payload.meta.test_mode !== policy.testMode)) return null;
  const status = attributes.status;
  if (typeof status !== 'string' || !Object.prototype.hasOwnProperty.call(ranks, status)) return null;
  if ((name === 'subscription_cancelled' && status !== 'cancelled') || (name === 'subscription_expired' && status !== 'expired')) return null;
  const parsedStatus = status as keyof typeof ranks;
  const nullableDate = (key: string) => attributes[key] == null ? null : date(attributes[key]);
  const renewsAt = nullableDate('renews_at'), expiresAt = nullableDate('ends_at');
  if ((attributes.renews_at != null && !renewsAt) || (attributes.ends_at != null && !expiresAt)) return null;
  return { uid, subscriptionId, customerId, version, rank: ranks[parsedStatus], eventName: name, patch: {
    lemonSqueezySubscriptionId: subscriptionId, lemonSqueezyCustomerId: customerId, variantId: policy.variantId,
    status: parsedStatus, subscribedAt: createdAt, renewsAt: renewsAt ?? undefined, expiresAt: expiresAt ?? undefined,
    cancelledAt: parsedStatus === 'cancelled' ? version : undefined,
    providerUpdatedAt: version, providerStateRank: ranks[parsedStatus],
  } };
}
export function eventDecision(current: SubscriptionDocument | null, event: SubscriptionEvent): 'apply' | 'ignore' | 'conflict' {
  if (!current) return event.eventName === 'subscription_created' ? 'apply' : 'conflict';
  if (current.lemonSqueezyCustomerId && current.lemonSqueezyCustomerId !== event.customerId) return 'conflict';
  const existingVersion = current.providerUpdatedAt || (current.lemonSqueezySubscriptionId ? current.updatedAt : undefined);
  if (existingVersion && (existingVersion > event.version || (existingVersion.getTime() === event.version.getTime() && (current.providerStateRank || 0) >= event.rank))) return 'ignore';
  if (current.lemonSqueezySubscriptionId && current.lemonSqueezySubscriptionId !== event.subscriptionId &&
      !(current.status === 'expired' && event.eventName === 'subscription_created')) return 'conflict';
  if (!current.lemonSqueezySubscriptionId && event.eventName !== 'subscription_created') return 'conflict';
  return 'apply';
}
