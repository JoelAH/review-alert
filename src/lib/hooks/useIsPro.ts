'use client';

import { useSubscription } from '@/components/dashboard/SubscriptionProvider';
import { isPro } from '@/lib/utils/planUtils';

/**
 * Client-side hook that returns whether the current user is on the Pro plan.
 * Reads subscription state from SubscriptionProvider context.
 * Returns false (Free) when the context value is null or undefined (fail-closed).
 */
export function useIsPro(): boolean {
  const subscription = useSubscription();
  return isPro(subscription);
}
