const mockAuth = jest.fn(), mockConnect = jest.fn(), mockSearch = jest.fn();
const mockDocuments = jest.fn();
jest.mock('@libs/lambda', () => ({ middyfy: (handler: unknown) => handler }));
jest.mock('@libs/security/auth', () => ({ authenticateSession: mockAuth,
  RequestError: class RequestError extends Error { constructor(message: string, public statusCode: number) { super(message); } },
}));
jest.mock('@libs/utilities/db', () => ({ connectDB: mockConnect }));
jest.mock('@libs/search/search-reviews', () => ({ ...jest.requireActual('@libs/search/search-reviews'), searchReviews: mockSearch }));
jest.mock('@libs/search/search-documents', () => ({ ...jest.requireActual('@libs/search/search-documents'), searchDocuments: mockDocuments }));
const { main } = require('../handler');
const { RequestError } = require('@libs/security/auth');
const { AIError } = require('@libs/ai/errors');
const body = { appIds: ['507f1f77bcf86cd799439012'], query: 'Freezes after login' };
beforeEach(() => {
  mockAuth.mockReset().mockResolvedValue('verified-owner'); mockConnect.mockReset().mockResolvedValue({});
  mockSearch.mockReset().mockResolvedValue({ reviews: [], mode: 'semantic', complete: false });
  mockDocuments.mockReset().mockResolvedValue({ chunks: [], mode: 'semantic', complete: false });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
it('routes the API Gateway document resource to document search with verified identity', async () => {
  const result = await main({ resource: '/search-documents', body: JSON.stringify(body) }, {});
  expect(result.statusCode).toBe(200); expect(result.headers['Cache-Control']).toBe('no-store');
  expect(mockDocuments).toHaveBeenCalledWith('verified-owner', body, expect.any(Number));
  expect(mockSearch).not.toHaveBeenCalled();
});
it('rejects caller-controlled resource/tenant/vector fields in document search before DB work', async () => {
  for (const extra of [{ resource: '/search-reviews' }, { tenantId: 'foreign' }, { queryVector: [1] }]) {
    expect((await main({ resource: '/search-documents', body: { ...body, ...extra } }, {})).statusCode).toBe(400);
  }
  expect(mockConnect).not.toHaveBeenCalled(); expect(mockDocuments).not.toHaveBeenCalled();
});
it('parses JSON after authentication and passes only verified identity with the Lambda deadline', async () => {
  const result = await main({ headers: { Authorization: 'Bearer session' }, body: JSON.stringify(body) }, { getRemainingTimeInMillis: () => 28000 });
  expect(result.statusCode).toBe(200); expect(result.headers['Cache-Control']).toBe('no-store');
  expect(mockSearch).toHaveBeenCalledWith('verified-owner', body, expect.any(Number));
  expect(mockAuth.mock.invocationCallOrder[0]).toBeLessThan(mockConnect.mock.invocationCallOrder[0]);
});
it('rejects invalid sessions before parsing or database work', async () => {
  mockAuth.mockRejectedValue(new RequestError('Unauthorized', 401));
  expect((await main({ body: 'bad JSON' }, {})).statusCode).toBe(401);
  expect(mockConnect).not.toHaveBeenCalled(); expect(mockSearch).not.toHaveBeenCalled();
});
it.each(['bad JSON with private text', JSON.stringify({ ...body, tenantId: 'foreign' }),
  JSON.stringify({ ...body, queryVector: [1] }), JSON.stringify({ ...body, query: '' })])('rejects malformed input safely before DB access', async input => {
  const result = await main({ body: input }, {});
  expect(result.statusCode).toBe(400); expect(mockConnect).not.toHaveBeenCalled();
  expect(result.body).not.toContain('private text');
});
it('bounds raw payload size', async () => {
  expect((await main({ body: ' '.repeat(8193) }, {})).statusCode).toBe(413);
  expect(mockConnect).not.toHaveBeenCalled();
});
it.each([
  [new AIError('AI_QUOTA_EXCEEDED'), 429], [new AIError('AI_INVALID_INPUT'), 400],
  [new AIError('AI_PROVIDER_FAILED'), 503], [new RequestError('App access denied', 403), 403],
  [new Error('private prompt and credentials'), 503],
])('maps failures to safe status codes', async (error, status) => {
  mockSearch.mockRejectedValue(error);
  const result = await main({ body }, {});
  expect(result.statusCode).toBe(status); expect(result.body).not.toContain('private');
  expect(result.headers['Cache-Control']).toBe('no-store');
});
export {};
