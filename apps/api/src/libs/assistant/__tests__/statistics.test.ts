const authorize = jest.fn(), aggregate = jest.fn();
jest.mock('../access', () => ({ authorizeAssistant: authorize }));
jest.mock('../../models/review', () => ({ ReviewModel: { aggregate } }));
const { reviewStatistics } = require('../statistics');
const app = 'a'.repeat(24), tenant = 'b'.repeat(24);
beforeEach(() => { authorize.mockReset().mockResolvedValue(tenant); aggregate.mockReset().mockReturnValue({ option: async () => [{ total: [{ count: 23 }], ratings: [], categories: [], days: [] }] }); });
it('uses tenant/app filters inside the first database stage and returns exact stored-corpus counts', async () => {
  const request = { appIds: [app], filters: { rating: 1, category: 'BUG', appVersion: '2.4' } };
  const result = await reviewStatistics('owner', request, new Date('2026-12-01T00:00:00Z'));
  expect(result.total).toBe(23); expect(result.dateFrom).toBe('2026-11-01T00:00:00.000Z');
  expect(aggregate.mock.calls[0][0][0].$match).toMatchObject({ user: tenant, appId: { $in: expect.any(Array) }, rating: 1, quest: 'BUG', appVersion: '2.4' });
  expect(authorize).toHaveBeenCalledTimes(2); expect(global.fetch).not.toHaveBeenCalled();
});
it('bounds time windows and denies unauthorized queries before aggregation', async () => {
  await expect(reviewStatistics('owner', { appIds: [app], filters: { dateFrom: '2020-01-01T00:00:00Z' } })).rejects.toThrow('STATISTICS_WINDOW_TOO_LARGE');
  authorize.mockRejectedValueOnce(new Error('not owned')); await expect(reviewStatistics('owner', { appIds: [app] })).rejects.toThrow();
  expect(aggregate).not.toHaveBeenCalled();
});
export {};
