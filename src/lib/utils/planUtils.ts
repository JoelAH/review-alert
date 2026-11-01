import { Subscription } from '@/lib/models/client/subscription';

// ── Plan constants ──────────────────────────────────────────────────────────

export const FREE_APP_LIMIT = 1;
export const PRO_APP_LIMIT = 50;
export const FREE_REVIEW_LIMIT = 5;

// ── Plan classification ─────────────────────────────────────────────────────

/**
 * Returns true for a database Pro grant or an eligible paid subscription.
 * Defaults to false (Free) for any null, undefined, or unrecognised state.
 */
export function isPro(subscription: Subscription | null | undefined): boolean {
  if (!subscription) return false;
  if (subscription.proOverride === true) return true;
  if (subscription.status === 'active') return true;
  if (
    subscription.status === 'cancelled' &&
    subscription.expiresAt &&
    new Date(subscription.expiresAt) > new Date()
  ) {
    return true;
  }
  return false;
}

// ── App cap ─────────────────────────────────────────────────────────────────

/**
 * Returns the subset of apps a user should see based on their plan.
 * Does NOT modify the original array.
 */
export function applyAppCap<T>(apps: T[], isProUser: boolean): T[] {
  const limit = isProUser ? PRO_APP_LIMIT : FREE_APP_LIMIT;
  return apps.slice(0, limit);
}

// ── Review limit ────────────────────────────────────────────────────────────

/**
 * Returns the reviews to display and the count of hidden reviews.
 */
export function applyReviewLimit<T>(
  reviews: T[],
  totalCount: number,
  isProUser: boolean
): { visibleReviews: T[]; hiddenCount: number } {
  if (isProUser) {
    return { visibleReviews: reviews, hiddenCount: 0 };
  }
  const visibleReviews = reviews.slice(0, FREE_REVIEW_LIMIT);
  const hiddenCount = Math.max(0, totalCount - FREE_REVIEW_LIMIT);
  return { visibleReviews, hiddenCount };
}

// ── UI predicates ───────────────────────────────────────────────────────────

/**
 * Returns true when the feed should show the upgrade prompt below the last
 * visible review card.
 */
export function shouldShowUpgradePrompt(
  isProUser: boolean,
  totalCount: number
): boolean {
  return !isProUser && totalCount > FREE_REVIEW_LIMIT;
}

/**
 * Returns true when the "Load More Reviews" button should be visible.
 * Free users at or above the review limit never see the button.
 */
export function shouldShowLoadMore(
  isProUser: boolean,
  hasMore: boolean,
  displayedCount: number
): boolean {
  if (!isProUser && displayedCount >= FREE_REVIEW_LIMIT) return false;
  return hasMore;
}
