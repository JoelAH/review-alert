const mockAuth = jest.fn(), mockConnect = jest.fn(), mockStart = jest.fn(), mockComplete = jest.fn(), mockCancel = jest.fn(), mockList = jest.fn();
const mockProcess = jest.fn();
jest.mock('@libs/lambda', () => ({ middyfy: (handler: unknown) => handler }));
jest.mock('@libs/security/auth', () => ({ authenticateSession: mockAuth,
  RequestError: class RequestError extends Error { constructor(message: string, public statusCode: number) { super(message); } } }));
jest.mock('@libs/utilities/db', () => ({ connectDB: mockConnect }));
jest.mock('@libs/documents/uploads', () => ({ ...jest.requireActual('@libs/documents/uploads'),
  startDocumentUpload: mockStart, completeDocumentUpload: mockComplete, cancelDocumentUpload: mockCancel, listDocuments: mockList }));
jest.mock('@libs/documents/recovery', () => ({ ...jest.requireActual('@libs/documents/recovery'), requestDocumentProcessing: mockProcess }));
const { main } = require('../handler');
const { RequestError } = require('@libs/security/auth');
const body = { appId: 'a'.repeat(24), filename: 'faq.md', contentType: 'text/markdown', sizeBytes: 10, sha256: 'b'.repeat(64) };
const id = '11111111-1111-4111-8111-111111111111';
let original: NodeJS.ProcessEnv;
beforeEach(() => {
  original = { ...process.env }; process.env.DOCUMENT_UPLOADS_ENABLED = 'true';
  mockAuth.mockReset().mockResolvedValue('verified-owner'); mockConnect.mockReset().mockResolvedValue({});
  for (const fn of [mockStart, mockComplete, mockCancel, mockList, mockProcess]) fn.mockReset().mockResolvedValue({ documentId: id });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
it('uses the authenticated recovery resource independently of upload enablement', async () => {
  process.env.DOCUMENT_UPLOADS_ENABLED = 'false'; process.env.DOCUMENT_RECOVERY_ENABLED = 'true';
  const input = { requestId: '22222222-2222-4222-8222-222222222222', expectedVersion: 0, operation: 'reindex' };
  const result = await main({ httpMethod: 'POST', resource: '/documents/{documentId}/process', pathParameters: { documentId: id }, body: JSON.stringify(input) }, {});
  expect(result.statusCode).toBe(200); expect(result.headers['Cache-Control']).toBe('no-store');
  expect(mockProcess).toHaveBeenCalledWith('verified-owner', id, input); expect(mockComplete).not.toHaveBeenCalled();
});
it('blocks disabled or injected recovery requests before DB work', async () => {
  const event = { httpMethod: 'POST', resource: '/documents/{documentId}/process', pathParameters: { documentId: id },
    body: { requestId: '22222222-2222-4222-8222-222222222222', expectedVersion: 0, operation: 'reindex' } };
  expect((await main(event, {})).statusCode).toBe(503);
  process.env.DOCUMENT_RECOVERY_ENABLED = 'true';
  expect((await main({ ...event, body: { ...event.body, tenantId: 'foreign' } }, {})).statusCode).toBe(400);
  expect(mockConnect).not.toHaveBeenCalled(); expect(mockProcess).not.toHaveBeenCalled();
});
afterEach(() => { process.env = original; });
it('authenticates before DB access and passes verified identity, not body identity', async () => {
  const response = await main({ httpMethod: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer session' } }, {});
  expect(response.statusCode).toBe(200); expect(response.headers['Cache-Control']).toBe('no-store');
  expect(mockStart).toHaveBeenCalledWith('verified-owner', body);
  expect(mockAuth.mock.invocationCallOrder[0]).toBeLessThan(mockConnect.mock.invocationCallOrder[0]);
});
it('denies missing sessions and disabled rollout before storage/DB work', async () => {
  mockAuth.mockRejectedValueOnce(new RequestError('Unauthorized', 401));
  expect((await main({ httpMethod: 'POST', body }, {})).statusCode).toBe(401);
  process.env.DOCUMENT_UPLOADS_ENABLED = 'false';
  expect((await main({ httpMethod: 'POST', body }, {})).statusCode).toBe(503);
  expect(mockConnect).not.toHaveBeenCalled(); expect(mockStart).not.toHaveBeenCalled();
});
it.each([JSON.stringify({ ...body, tenantId: 'foreign' }), JSON.stringify({ ...body, uploadKey: 'foreign' }), 'private invalid JSON', ' '.repeat(4097)])('rejects malformed/oversized metadata before DB work', async input => {
  const response = await main({ httpMethod: 'POST', body: input }, {});
  expect([400, 413]).toContain(response.statusCode); expect(mockConnect).not.toHaveBeenCalled();
  expect(response.body).not.toContain('private');
});
it('routes completion and cancellation by an owned document ID without accepting other storage inputs', async () => {
  await main({ httpMethod: 'POST', pathParameters: { documentId: id } }, {});
  expect(mockComplete).toHaveBeenCalledWith('verified-owner', id);
  await main({ httpMethod: 'DELETE', pathParameters: { documentId: id } }, {});
  expect(mockCancel).toHaveBeenCalledWith('verified-owner', id);
  expect((await main({ httpMethod: 'POST', pathParameters: { documentId: id }, body: '{"bucket":"foreign"}' }, {})).statusCode).toBe(400);
});
it('lists metadata with app scope delegated to the authorized service', async () => {
  await main({ httpMethod: 'GET', queryStringParameters: { appId: body.appId } }, {});
  expect(mockList).toHaveBeenCalledWith('verified-owner', body.appId);
});
it('keeps owned listing/cancellation accessible when new uploads are disabled', async () => {
  process.env.DOCUMENT_UPLOADS_ENABLED = 'false';
  expect((await main({ httpMethod: 'GET', queryStringParameters: { appId: body.appId } }, {})).statusCode).toBe(200);
  expect((await main({ httpMethod: 'DELETE', pathParameters: { documentId: id } }, {})).statusCode).toBe(200);
});
it.each([new Error('private S3 response and credentials'), new RequestError('App access denied', 403)])('sanitizes failures and never logs raw SDK exceptions', async error => {
  mockStart.mockRejectedValue(error);
  const response = await main({ httpMethod: 'POST', body }, {});
  expect([403, 503]).toContain(response.statusCode); expect(response.body).not.toContain('private');
  expect(JSON.stringify((console.error as jest.Mock).mock.calls)).not.toContain('credentials');
});
export {};
