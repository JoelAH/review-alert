const authorize = jest.fn(), search = jest.fn(), documents = jest.fn(), stats = jest.fn(), exists = jest.fn();
jest.mock('../tool-audit', () => ({ auditFeedbackTool: async () => {} }));
jest.mock('../access', () => ({ authorizeAssistant: authorize }));
jest.mock('../../search/search-reviews', () => ({ searchReviews: search }));
jest.mock('../../search/search-documents', () => ({ searchDocuments: documents }));
jest.mock('../statistics', () => ({ reviewStatistics: stats }));
jest.mock('../../models/review', () => ({ ReviewModel: { exists } }));
const { feedbackInvestigatorTools } = require('../tools');
const app = 'a'.repeat(24);
beforeEach(() => { authorize.mockReset().mockResolvedValue('tenant'); search.mockReset().mockResolvedValue({ reviews: [] });
  documents.mockReset().mockResolvedValue({ chunks: [] }); stats.mockReset().mockResolvedValue({ total: 2, days: [] });
  exists.mockReset().mockReturnValue({ maxTimeMS: async () => null }); });
it('uses real LangChain structured tools with trusted actor/application context', async () => {
  const tools = feedbackInvestigatorTools('verified-user', [app], Date.now() + 60000);
  await tools.find(tool => tool.name === 'searchReviews').invoke({ query: 'login freezes' });
  expect(search).toHaveBeenCalledWith('verified-user', { appIds: [app], query: 'login freezes' }, expect.any(Number));
  expect(tools.some(tool => /createApproved|http|database|shell/.test(tool.name))).toBe(false);
});
it('rejects tenant overrides and Mongo operators through schemas before business calls', async () => {
  const tool = feedbackInvestigatorTools('verified-user', [app], Date.now() + 60000)[0];
  await expect(tool.invoke({ query: 'login', tenantId: 'foreign' })).rejects.toThrow();
  await expect(tool.invoke({ query: { $ne: '' } })).rejects.toThrow(); expect(search).not.toHaveBeenCalled();
});
it('drafts do not write tasks or publish replies and sensitive input is redacted', async () => {
  const tools = feedbackInvestigatorTools('verified-user', [app], Date.now() + 60000);
  const draft = await tools.find(tool => tool.name === 'draftDevelopmentTask').invoke({ title: 'Fix login', details: 'Contact person@example.com', priority: 'HIGH' });
  expect(draft).toMatchObject({ taskCreated: false, approvalRequired: true, details: 'Contact [email]' });
  await expect(tools.find(tool => tool.name === 'draftReviewResponse').invoke({ reviewId: 'b'.repeat(24), text: 'Hello' })).rejects.toThrow('REVIEW_ACCESS_DENIED');
  expect(global.fetch).not.toHaveBeenCalled();
});
it('caps calls, checks current authorization and returns honest missing release history', async () => {
  const tools = feedbackInvestigatorTools('verified-user', [app], Date.now() + 60000), history = tools.find(tool => tool.name === 'getAppReleaseHistory');
  expect(await history.invoke({})).toMatchObject({ available: false });
  for (let i = 0; i < 7; i++) await history.invoke({});
  await expect(history.invoke({})).rejects.toThrow('TOOL_EXECUTION_LIMIT');
  authorize.mockRejectedValueOnce(new Error('removed app'));
  await expect(feedbackInvestigatorTools('verified-user', [app], Date.now() + 60000)[0].invoke({ query: 'hi' })).rejects.toThrow('removed app');
});
export {};
