/** @jest-environment node */
jest.mock('server-only', () => ({}));
jest.mock('@/lib/models/server/subscription', () => ({ __esModule: true, default: { findOne: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn() } }));
import Model from '@/lib/models/server/subscription';
import { applySubscriptionEvent } from '../apply-subscription-event';
import { SubscriptionEvent } from '../subscription-event';
const db = Model as any;
const item: SubscriptionEvent = { uid: 'owner', subscriptionId: '123', customerId: '30', version: new Date('2026-01-02'), rank: 1, eventName: 'subscription_created', patch: {
  status: 'active', lemonSqueezySubscriptionId: '123', lemonSqueezyCustomerId: '30', providerUpdatedAt: new Date('2026-01-02'), providerStateRank: 1,
} };
beforeEach(() => jest.resetAllMocks());
it('uses a stable primary key on concurrent first deliveries', async () => {
  db.findOne.mockReturnValue({ lean: async () => null }); db.create.mockResolvedValue({});
  await applySubscriptionEvent(item); await applySubscriptionEvent(item);
  expect(String(db.create.mock.calls[0][0]._id)).toBe(String(db.create.mock.calls[1][0]._id));
  expect(db.create.mock.calls[0][0]).not.toHaveProperty('proOverride');
});
it('re-reads after a concurrent creator wins instead of creating another row', async () => {
  db.findOne.mockReturnValueOnce({ lean: async () => null }).mockReturnValueOnce({ lean: async () => ({ uid: 'owner', ...item.patch }) });
  db.create.mockRejectedValue({ code: 11000 });
  expect(await applySubscriptionEvent(item)).toBe('ignored'); expect(db.create).toHaveBeenCalledTimes(1);
});
it('uses compare-and-set and never overwrites an owner override', async () => {
  const current = { _id: 'row', uid: 'owner', proOverride: true, lemonSqueezySubscriptionId: '123', providerUpdatedAt: new Date('2026-01-01'), providerStateRank: 1, status: 'active' };
  db.findOne.mockReturnValue({ lean: async () => current }); db.findOneAndUpdate.mockResolvedValue({});
  expect(await applySubscriptionEvent(item)).toBe('applied');
  const [filter, update] = db.findOneAndUpdate.mock.calls[0];
  expect(filter).toMatchObject({ _id: 'row', uid: 'owner', providerUpdatedAt: current.providerUpdatedAt, lemonSqueezySubscriptionId: '123' });
  expect(update.$set).not.toHaveProperty('proOverride'); expect(update.$unset).toHaveProperty('expiresAt');
});
it('re-evaluates a newer concurrent event and ignores the stale update', async () => {
  db.findOne.mockReturnValueOnce({ lean: async () => ({ _id: 'row', uid: 'owner', ...item.patch, providerUpdatedAt: new Date('2026-01-01') }) })
    .mockReturnValueOnce({ lean: async () => ({ _id: 'row', uid: 'owner', ...item.patch, status: 'expired', providerUpdatedAt: new Date('2026-01-03') }) });
  db.findOneAndUpdate.mockResolvedValue(null);
  expect(await applySubscriptionEvent(item)).toBe('ignored'); expect(db.findOneAndUpdate).toHaveBeenCalledTimes(1);
});
