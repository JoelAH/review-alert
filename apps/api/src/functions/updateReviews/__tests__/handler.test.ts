const mockAuth = jest.fn();
const mockConnect = jest.fn();
const mockUpdate = jest.fn();
jest.mock('@libs/lambda', () => ({ middyfy: (handler: unknown) => handler }));
jest.mock('@libs/security/auth', () => ({
  authenticateSession: mockAuth,
  RequestError: class RequestError extends Error { constructor(message: string, public statusCode: number) { super(message); } },
}));
jest.mock('@libs/utilities/db', () => ({ connectDB: mockConnect }));
jest.mock('../update', () => ({ update: mockUpdate }));
const { main } = require('../handler');
const { RequestError } = require('@libs/security/auth');

beforeEach(() => {
  mockAuth.mockReset().mockResolvedValue('verified-owner');
  mockConnect.mockReset().mockResolvedValue({});
  mockUpdate.mockReset().mockResolvedValue({ processed: ['app-id'] });
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

it('uses verified identity and a Lambda deadline rather than a body user ID', async () => {
  const result = await main({ headers: { Authorization: 'Bearer test-session' }, body: { ids: ['app-id'], uid: 'attacker' } }, { getRemainingTimeInMillis: () => 28000 });
  expect(result.statusCode).toBe(200);
  expect(mockUpdate).toHaveBeenCalledWith(['app-id'], 'verified-owner', expect.any(Number));
  expect(mockAuth.mock.invocationCallOrder[0]).toBeLessThan(mockConnect.mock.invocationCallOrder[0]);
});

it('rejects unauthenticated requests before any database or collection work', async () => {
  mockAuth.mockRejectedValue(new RequestError('Unauthorized', 401));
  expect((await main({ headers: {}, body: { ids: [] } }, {})).statusCode).toBe(401);
  expect(mockConnect).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
});

it('returns a safe error without provider/database internals', async () => {
  mockUpdate.mockRejectedValue(new Error('credentials and private prompt'));
  const result = await main({ body: { ids: [] } }, {});
  expect(result.statusCode).toBe(500);
  expect(result.body).not.toContain('credentials');
  expect(result.body).toContain('Review collection failed');
});
export {};
