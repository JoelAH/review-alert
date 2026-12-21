const mockVerify = jest.fn();
const mockInit = jest.fn();
jest.mock('firebase-admin/app', () => ({ getApps: () => [], cert: jest.fn(value => value), initializeApp: mockInit }));
jest.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifySessionCookie: mockVerify }) }));
const { authenticateSession } = require('../auth');

beforeEach(() => {
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = '{}';
  mockInit.mockReset().mockReturnValue({ name: 'appreviewquest-api' });
  mockVerify.mockReset().mockResolvedValue({ uid: 'firebase-owner' });
});

it('verifies revocation and derives identity from the session rather than request identifiers', async () => {
  await expect(authenticateSession({ authorization: 'Bearer test-session' })).resolves.toBe('firebase-owner');
  expect(mockVerify).toHaveBeenCalledWith('test-session', true);
});

it.each([{}, { Authorization: 'api-key-only' }])('rejects missing bearer credentials before initialization', async headers => {
  await expect(authenticateSession(headers)).rejects.toMatchObject({ statusCode: 401 });
  expect(mockInit).not.toHaveBeenCalled();
});

it('does not expose token details on verification failure', async () => {
  mockVerify.mockRejectedValue(new Error('private token content'));
  await expect(authenticateSession({ Authorization: 'Bearer invalid' })).rejects.toMatchObject({ statusCode: 401, message: 'Unauthorized' });
});

it('fails closed on missing service-account configuration', async () => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  await expect(authenticateSession({ Authorization: 'Bearer token' })).rejects.toMatchObject({ statusCode: 503, message: 'Authentication unavailable' });
  expect(mockVerify).not.toHaveBeenCalled();
});

export {};
