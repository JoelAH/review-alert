const authorize = jest.fn(), stats = jest.fn(), gather = jest.fn(), answer = jest.fn(), validate = jest.fn();
jest.mock('../access', () => ({ authorizeAssistant: authorize }));
jest.mock('../statistics', () => ({ reviewStatistics: stats }));
jest.mock('../retrieval', () => ({ gatherAssistantEvidence: gather }));
jest.mock('../answer', () => ({ answerFromEvidence: answer }));
const { investigateFeedback } = require('../service');
beforeEach(() => {
  authorize.mockReset().mockResolvedValue('owner'); stats.mockReset().mockResolvedValue({ total: 4, dateFrom: '2026-11-01T00:00:00Z', dateTo: '2026-12-01T00:00:00Z' });
  gather.mockReset().mockResolvedValue({ evidence: [], revalidate: validate }); validate.mockReset().mockResolvedValue(true);
  answer.mockReset().mockResolvedValue({ insufficientEvidence: true, claims: [] });
});
it('answers statistics mode without retrieving or invoking a model', async () => {
  expect(await investigateFeedback('owner', { mode: 'statistics', appIds: ['a'.repeat(24)] }, Date.now() + 60000)).toMatchObject({ statistics: { total: 4 } });
  expect(gather).not.toHaveBeenCalled(); expect(answer).not.toHaveBeenCalled();
});
it('aligns review retrieval with the exact statistics window and refuses stale evidence', async () => {
  validate.mockResolvedValue(false);
  await expect(investigateFeedback('owner', { mode: 'investigate', appIds: ['a'.repeat(24)] }, Date.now() + 60000)).rejects.toThrow('EVIDENCE_CHANGED_DURING_ANSWER');
  expect(gather.mock.calls[0][1].filters).toMatchObject({ dateFrom: '2026-11-01T00:00:00Z', dateTo: '2026-12-01T00:00:00Z' });
});
it('registers document dependencies before the answer call so cancellation can revoke a running result', async () => {
  const register = jest.fn(async () => {});
  await investigateFeedback('owner', { mode: 'investigate', appIds: ['a'.repeat(24)] }, Date.now() + 60000, register);
  expect(register.mock.invocationCallOrder[0]).toBeLessThan(answer.mock.invocationCallOrder[0]);
});
export {};
