import 'server-only';
import { SubscriptionDocument } from '@/lib/models/server/subscription';

/**
 * Server-side Pro classification. Accepts a Mongoose SubscriptionDocument
 * (or null) and applies the same logic as the client-side `isPro`.
 *
 * Defaults to false (Free) for any null or unrecognised state (fail-closed).
 */
export function isProServer(
  subscriptionDoc: SubscriptionDocument | null
): boolean {
  if (!subscriptionDoc) return false;
  if (subscriptionDoc.proOverride === true) return true;
  if (subscriptionDoc.status === 'active') return true;
  if (
    subscriptionDoc.status === 'cancelled' &&
    subscriptionDoc.expiresAt &&
    subscriptionDoc.expiresAt > new Date()
  ) {
    return true;
  }
  return false;
}
