const reserve = jest.fn(), settle = jest.fn(), cancel = jest.fn(), invoke = jest.fn();
const update = jest.fn(), admit = jest.fn();
jest.mock('../../ai/embeddings', () => ({ invokeEmbeddings: invoke }));
jest.mock('../../ai/usage', () => ({ reserveUsage: reserve, settleUsage: settle, cancelUsage: cancel }));
jest.mock('../../models/ai-usage', () => ({ AIUsageModel: { updateOne: update, findOneAndUpdate: admit } }));
jest.mock('../../ai/observability', () => ({ observeModelOperation: async (_ctx, _count, _cfg, work) => work(async (_n, _retry, call) => call()) }));
const { embedSearchQuery, prepareSearchQuery } = require('../query-embedding');
beforeEach(() => {
  reserve.mockReset().mockResolvedValue({ id: 'monthly-reservation' }); settle.mockReset().mockResolvedValue(undefined);
  cancel.mockReset(); invoke.mockReset(); update.mockReset().mockResolvedValue({}); admit.mockReset().mockResolvedValue({});
});
const context = (suffix: string) => ({ actorUid: 'firebase-owner', tenantId: 'a'.repeat(24), appIds: ['b'.repeat(24)],
  deadlineAt: Date.now() + 60000, suffix });
it('keeps monthly quotas and settlement around the guarded provider, with no default-provider fallback', async () => {
  const guarded = jest.fn(async () => ({ vectors: [Array(512).fill(0.1)], usage: { inputTokens: 3, outputTokens: 0 } }));
  const ctx = context('ok'), query = prepareSearchQuery('unique guarded integration query');
  await embedSearchQuery(ctx, query, 'documents', guarded);
  expect(reserve).toHaveBeenCalled(); expect(guarded).toHaveBeenCalledWith([query.text]);
  expect(reserve.mock.invocationCallOrder[0]).toBeLessThan(guarded.mock.invocationCallOrder[0]);
  expect(settle).toHaveBeenCalledWith({ id: 'monthly-reservation' }, { inputTokens: 3, outputTokens: 0 });
  await embedSearchQuery(ctx, query, 'documents', guarded);
  expect(guarded).toHaveBeenCalledTimes(1); expect(reserve).toHaveBeenCalledTimes(2); expect(invoke).not.toHaveBeenCalled();
});
it('does not enter the demo guard when monthly quota admission fails', async () => {
  reserve.mockRejectedValueOnce(new Error('quota denied')); const guarded = jest.fn();
  await expect(embedSearchQuery(context('denied'), prepareSearchQuery('quota denial integration query'), 'documents', guarded)).rejects.toThrow('quota denied');
  expect(guarded).not.toHaveBeenCalled(); expect(invoke).not.toHaveBeenCalled();
});
it('never retries or falls back after the demo guard rejects an attempt', async () => {
  const guarded = jest.fn(async () => { throw new Error('DEMO_ATTEMPT_DENIED'); });
  await expect(embedSearchQuery(context('budget-denied'), prepareSearchQuery('demo denial integration query'), 'documents', guarded)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  expect(guarded).toHaveBeenCalledTimes(1); expect(invoke).not.toHaveBeenCalled();
  // Existing query accounting stays conservative if provider entry is uncertain.
  expect(settle).toHaveBeenCalledWith({ id: 'monthly-reservation' });
});

export {};
