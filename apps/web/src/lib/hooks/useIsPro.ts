'use client';

import { useSubscription } from '@/components/dashboard/SubscriptionProvider';
import { isPro } from '@/lib/utils/planUtils';

/**
 * Client-side hook that returns whether the current user has Pro access,
 * through either a database override or an eligible subscription.
 * Reads subscription state from SubscriptionProvider context.
 * Returns false (Free) when the context value is null or undefined (fail-closed).
 */
export function useIsPro(): boolean {
  const subscription = useSubscription();
  return isPro(subscription);
}
