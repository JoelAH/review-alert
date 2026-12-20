const authenticate = jest.fn(), connect = jest.fn(), submit = jest.fn(), read = jest.fn(), send = jest.fn();
jest.mock('@libs/lambda', () => ({ middyfy: handler => handler }));
jest.mock('@libs/security/auth', () => ({ ...jest.requireActual('@libs/security/auth'), authenticateSession: authenticate }));
jest.mock('@libs/utilities/db', () => ({ connectDB: connect }));
jest.mock('@libs/assistant/runs', () => ({ submitAssistant: submit, readAssistant: read }));
jest.mock('@aws-sdk/client-lambda', () => ({ LambdaClient: jest.fn(() => ({ send, destroy: () => {} })), InvokeCommand: class { constructor(public input: unknown) {} } }));
const { main } = require('../handler');
const runId = 'a'.repeat(64); let original: NodeJS.ProcessEnv;
beforeEach(() => { original = { ...process.env }; process.env.ASSISTANT_WORKER_FUNCTION = 'fixed-worker'; authenticate.mockReset().mockResolvedValue('verified-user');
  connect.mockReset().mockResolvedValue(undefined); submit.mockReset().mockResolvedValue({ runId, status: 'queued', dispatch: true }); read.mockReset().mockResolvedValue({ runId, status: 'completed' });
  send.mockReset().mockResolvedValue({ StatusCode: 202 }); jest.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { process.env = original; });
const context = () => ({ callbackWaitsForEmptyEventLoop: true });
it('authenticates first, returns 202 and sends only the durable run ID to the fixed worker', async () => {
  const result = await main({ httpMethod: 'POST', body: '{}', headers: {} }, context());
  expect(result.statusCode).toBe(202); expect(submit).toHaveBeenCalledWith('verified-user', {});
  expect(send.mock.calls[0][0].input).toMatchObject({ FunctionName: 'fixed-worker', InvocationType: 'Event' });
  expect(JSON.parse(send.mock.calls[0][0].input.Payload.toString())).toEqual({ type: 'assistant.work', runId });
});
it('does not connect, dispatch or parse untrusted data before authentication succeeds', async () => {
  authenticate.mockRejectedValueOnce(new Error('invalid session'));
  expect((await main({ httpMethod: 'POST', body: 'bad' }, context())).statusCode).toBe(503);
  expect(connect).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
});
it('preserves the run on uncertain async submission without model execution or a second invocation', async () => {
  send.mockRejectedValueOnce(new Error('ambiguous dispatch'));
  const result = await main({ httpMethod: 'POST', body: '{}' }, context()); expect(result.statusCode).toBe(202);
  expect(send).toHaveBeenCalledTimes(1); expect(JSON.parse(result.body).runId).toBe(runId);
});
it('returns only an actor-authorized run and never dispatches on GET', async () => {
  expect((await main({ httpMethod: 'GET', pathParameters: { runId } }, context())).statusCode).toBe(200);
  expect(read).toHaveBeenCalledWith('verified-user', runId); expect(send).not.toHaveBeenCalled();
});
export {};
