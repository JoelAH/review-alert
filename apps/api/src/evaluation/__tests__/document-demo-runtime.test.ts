import { createHash } from 'node:crypto';
const owned = jest.fn(), embed = jest.fn(), search = jest.fn(), invoke = jest.fn();
const open = jest.fn(), execute = jest.fn(), confirm = jest.fn();
const database = { databaseName: 'appalert_test' };
jest.mock('mongoose', () => ({ __esModule: true, default: { connection: { db: database, readyState: 1 } } }));
jest.mock('../../libs/documents/drafts', () => ({ ownedDocument: owned }));
jest.mock('../../libs/documents/embeddings', () => ({ embedDocumentChunks: embed }));
jest.mock('../../libs/search/search-documents', () => ({ searchDocuments: search }));
jest.mock('../../libs/ai/embeddings', () => ({ invokeEmbeddings: invoke }));
jest.mock('../../libs/search/document-vector-index', () => ({}));
jest.mock('../document-demo-budget', () => ({ documentDemoBudget: jest.fn(() => ({ open, execute, confirmDocumentReady: confirm })) }));
const { openDocumentDemoRuntime } = require('../document-demo-runtime');
const { documentDemoBudget } = require('../document-demo-budget');
const mongoose = require('mongoose').default;
const { DOCUMENT_DEMO } = require('../document-staging');
const uid = 'firebase-staging-owner';
const approval = { runId: '12345678-1234-4234-8234-123456789012', tenantId: 'a'.repeat(24), appId: 'b'.repeat(24),
  actorHash: createHash('sha256').update(uid).digest('hex'), expiresAt: new Date(Date.now() + 600000),
  documentId: '11111111-1111-4111-8111-111111111111' };
const document = { tenantId: approval.tenantId, appId: approval.appId, state: 'chunked',
  sha256: createHash('sha256').update(DOCUMENT_DEMO.text).digest('hex') };
let original: NodeJS.ProcessEnv;
beforeEach(() => {
  original = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'development', DOCUMENT_DEMO_RUNTIME_ENABLED: 'true', AI_CLASSIFICATION_ENABLED: 'false',
    AI_REVIEW_JOBS_ENABLED: 'false', AI_SEMANTIC_SEARCH_ENABLED: 'false', DOCUMENT_CLEANUP_ENABLED: 'false', DOCUMENT_EXTRACTION_ENABLED: 'false',
    AI_TRACE_EXPORT_ENABLED: 'false', LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false' });
  delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  mongoose.connection.db = database; mongoose.connection.readyState = 1;
  owned.mockReset().mockResolvedValue(document); open.mockReset().mockResolvedValue(undefined);
  confirm.mockReset().mockResolvedValue(undefined);
  execute.mockReset().mockImplementation(async (_stage, text, callback) => callback(text));
  invoke.mockReset().mockResolvedValue({ vectors: [Array(512).fill(0.1)], usage: { inputTokens: 10, outputTokens: 0 } });
  embed.mockReset().mockImplementation(async (_uid, _id, _deadline, provider) => { await provider([DOCUMENT_DEMO.text]); return { stored: 1, complete: true }; });
  search.mockReset().mockImplementation(async (_uid, _input, _deadline, provider) => { await provider([DOCUMENT_DEMO.query]); return { chunks: [] }; });
});
afterEach(() => { process.env = original; });

it('opens only the approved test scope, without spending or starting background work', async () => {
  await openDocumentDemoRuntime(approval, uid);
  expect(owned).toHaveBeenCalledWith(uid, approval.documentId, false);
  expect(documentDemoBudget).toHaveBeenCalledWith(database, approval); expect(open).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled(); expect(embed).not.toHaveBeenCalled(); expect(search).not.toHaveBeenCalled();
});
it('routes both real service provider callbacks through the run budget', async () => {
  const runtime = await openDocumentDemoRuntime(approval, uid), deadline = Date.now() + 60000;
  await runtime.embedDocument(deadline); await runtime.search(deadline);
  expect(embed).toHaveBeenCalledWith(uid, approval.documentId, deadline, expect.any(Function));
  expect(search).toHaveBeenCalledWith(uid, { appIds: [approval.appId], documentIds: [approval.documentId], query: DOCUMENT_DEMO.query }, deadline, expect.any(Function));
  expect(execute.mock.calls.map(call => call[0])).toEqual(['document', 'query']);
  expect(invoke.mock.calls.map(call => call[0])).toEqual([[DOCUMENT_DEMO.text], [DOCUMENT_DEMO.query]]);
  expect(confirm).toHaveBeenCalledTimes(1);
});
it.each(['DOCUMENT_DEMO_RUNTIME_ENABLED', 'NODE_ENV', 'AI_CLASSIFICATION_ENABLED', 'AI_REVIEW_JOBS_ENABLED',
  'AI_SEMANTIC_SEARCH_ENABLED', 'DOCUMENT_CLEANUP_ENABLED', 'DOCUMENT_EXTRACTION_ENABLED', 'AI_TRACE_EXPORT_ENABLED',
  'LANGSMITH_TRACING', 'LANGCHAIN_TRACING_V2'])('fails closed on unsafe local configuration: %s', async flag => {
  process.env[flag] = 'unsafe';
  await expect(openDocumentDemoRuntime(approval, uid)).rejects.toThrow('DEMO_LOCAL_RUNTIME_REQUIRED');
  expect(open).not.toHaveBeenCalled(); expect(invoke).not.toHaveBeenCalled();
});
it('rejects Lambda, production DB, disconnected DB and mismatched actors', async () => {
  process.env.AWS_LAMBDA_FUNCTION_NAME = 'existing-lambda';
  await expect(openDocumentDemoRuntime(approval, uid)).rejects.toThrow('DEMO_LOCAL_RUNTIME_REQUIRED');
  delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  mongoose.connection.db = { databaseName: 'appalert' };
  await expect(openDocumentDemoRuntime(approval, uid)).rejects.toThrow('DEMO_ISOLATED_DATABASE_REQUIRED');
  mongoose.connection.db = database; mongoose.connection.readyState = 0;
  await expect(openDocumentDemoRuntime(approval, uid)).rejects.toThrow('DEMO_ISOLATED_DATABASE_REQUIRED');
  mongoose.connection.readyState = 1;
  await expect(openDocumentDemoRuntime(approval, 'another-uid')).rejects.toThrow('DEMO_ACTOR_MISMATCH');
  expect(open).not.toHaveBeenCalled();
});
it.each([{ tenantId: 'f'.repeat(24) }, { appId: 'e'.repeat(24) }, { sha256: '0'.repeat(64) }, { state: 'cancelled' }])
  ('rejects foreign, changed or unprepared documents before ledger writes: %j', async change => {
    owned.mockResolvedValue({ ...document, ...change });
    await expect(openDocumentDemoRuntime(approval, uid)).rejects.toThrow(/DEMO_(SCOPE_MISMATCH|PREPARED_FIXTURE_REQUIRED)/);
    expect(open).not.toHaveBeenCalled(); expect(invoke).not.toHaveBeenCalled();
  });
it('rechecks ownership and connection before every provider call', async () => {
  const runtime = await openDocumentDemoRuntime(approval, uid);
  embed.mockImplementationOnce(async (_uid, _id, _deadline, provider) => {
    owned.mockRejectedValueOnce(new Error('access revoked')); await provider([DOCUMENT_DEMO.text]);
  });
  await expect(runtime.embedDocument(Date.now() + 60000)).rejects.toThrow('access revoked');
  expect(execute).not.toHaveBeenCalled(); expect(invoke).not.toHaveBeenCalled();
  mongoose.connection.db = { databaseName: 'appalert_test' };
  await expect(runtime.search(Date.now() + 60000)).rejects.toThrow('DEMO_CONNECTION_CHANGED');
});
it('never falls back to the provider when admission fails, or for batches', async () => {
  const runtime = await openDocumentDemoRuntime(approval, uid);
  execute.mockRejectedValueOnce(new Error('DEMO_ATTEMPT_DENIED'));
  await expect(runtime.embedDocument(Date.now() + 60000)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  embed.mockImplementationOnce(async (_uid, _id, _deadline, provider) => provider(['one', 'two']));
  await expect(runtime.embedDocument(Date.now() + 60000)).rejects.toThrow('DEMO_SINGLE_INPUT_REQUIRED');
  expect(invoke).not.toHaveBeenCalled();
});
it('acknowledges completed cache hits without calling the provider, but not incomplete results', async () => {
  const runtime = await openDocumentDemoRuntime(approval, uid);
  embed.mockResolvedValueOnce({ complete: true, stored: 0 });
  await runtime.embedDocument(Date.now() + 60000); expect(confirm).toHaveBeenCalledTimes(1);
  embed.mockResolvedValueOnce({ complete: false, stored: 0 });
  await runtime.embedDocument(Date.now() + 60000); expect(confirm).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled();
});

export {};
