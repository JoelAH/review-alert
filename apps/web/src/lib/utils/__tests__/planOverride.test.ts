/** @jest-environment node */

jest.mock('server-only', () => ({}));

import {
  isPro, applyAppCap, applyReviewLimit, shouldShowUpgradePrompt,
  shouldShowLoadMore, PRO_APP_LIMIT,
} from '../planUtils';
import { isProServer } from '../planUtils.server';
import SubscriptionModel, { formatSubscription } from '@/lib/models/server/subscription';
import type { SubscriptionStatus } from '@/lib/models/client/subscription';

const uid = 'override-test-user';
const statuses: (SubscriptionStatus | undefined)[] = [
  undefined, 'active', 'cancelled', 'expired', 'past_due', 'paused', 'unpaid',
];

describe('Database Pro override', () => {
  it.each(statuses)('grants server and client access with billing status %s', status => {
    const doc = { uid, status, proOverride: true, expiresAt: new Date('2020-01-01') };
    expect(isProServer(doc)).toBe(true);
    expect(isPro(formatSubscription(doc))).toBe(true);
  });

  it('preserves the grant when serializing a real subscription document', () => {
    const doc = new SubscriptionModel({ uid, proOverride: true });
    expect(isProServer(doc)).toBe(true);
    expect(formatSubscription(doc)).toMatchObject({ uid, proOverride: true });
    expect(isPro(formatSubscription(doc))).toBe(true);
    expect(doc.status).toBeUndefined();
  });

  it('defaults new and legacy subscription records to normal access rules', () => {
    expect(new SubscriptionModel({ uid }).proOverride).toBe(false);
    expect(formatSubscription({ uid }).proOverride).toBe(false);
    expect(isProServer(null)).toBe(false);
    expect(isPro(null)).toBe(false);
    expect(isProServer({ uid })).toBe(false);
    expect(isPro(formatSubscription({ uid }))).toBe(false);
  });

  it.each([false, undefined, 'true', 1])('does not accept a non-Boolean-true grant: %s', proOverride => {
    const doc = { uid, proOverride } as any;
    expect(isProServer(doc)).toBe(false);
    expect(isPro(doc)).toBe(false);
    expect(formatSubscription(doc).proOverride).toBe(false);
  });

  it('restores normal billing rules when the grant is revoked', () => {
    for (const [status, expiresAt, expected] of [
      ['active', undefined, true],
      ['expired', undefined, false],
      ['cancelled', new Date(Date.now() + 86400000), true],
      ['cancelled', new Date('2020-01-01'), false],
    ] as const) {
      const doc = { uid, status, expiresAt, proOverride: false };
      expect(isProServer(doc)).toBe(expected);
      expect(isPro(formatSubscription(doc))).toBe(expected);
    }
  });

  it('uses paid plan limits and removes review upgrade gates for an override', () => {
    const pro = isPro(formatSubscription({ uid, proOverride: true }));
    const apps = Array.from({ length: PRO_APP_LIMIT + 1 }, (_, id) => ({ id }));
    const reviews = Array.from({ length: 20 }, (_, id) => ({ id }));
    expect(applyAppCap(apps, pro)).toHaveLength(PRO_APP_LIMIT);
    expect(applyReviewLimit(reviews, 40, pro)).toEqual({ visibleReviews: reviews, hiddenCount: 0 });
    expect(shouldShowUpgradePrompt(pro, 40)).toBe(false);
    expect(shouldShowLoadMore(pro, true, 20)).toBe(true);
  });
});
