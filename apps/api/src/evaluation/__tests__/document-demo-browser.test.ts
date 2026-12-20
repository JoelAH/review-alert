import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
const authenticate = jest.fn();
const cleanup = jest.fn();
jest.mock('../document-demo-cleanup', () => ({ cleanupDemoFixture: cleanup }));
jest.mock('../../libs/security/auth', () => ({ authenticateSession: authenticate }));
const prepared = jest.fn(), fixture = jest.fn(), owned = jest.fn(), extract = jest.fn(), exists = jest.fn();
const upload = jest.fn(), complete = jest.fn(), cancel = jest.fn(), list = jest.fn();
const database = { databaseName: 'appalert_test', collection: jest.fn(() => ({ findOne: async () => ({}) })) };
jest.mock('mongoose', () => ({ __esModule: true, default: { connection: { db: database, readyState: 1 } } }));
jest.mock('../document-demo-launcher', () => ({ prepareDemoIdentity: prepared, fixtureForActor: fixture }));
jest.mock('../document-staging', () => ({ DOCUMENT_DEMO: { database: 'appalert_test', filename: 'staging-login-notes.md', text: 'sample' } }));
jest.mock('../../libs/documents/drafts', () => ({ ownedDocument: owned }));
jest.mock('../../libs/documents/ingestion', () => ({ processDocumentExtractions: extract }));
jest.mock('../../libs/models/knowledge-document', () => ({ KnowledgeDocumentModel: { exists } }));
jest.mock('../../libs/documents/uploads', () => ({ startDocumentUpload: upload, completeDocumentUpload: complete, cancelDocumentUpload: cancel, listDocuments: list }));
const { assertBrowserPolicy, dispatchBrowserDemo, demoBrowserInput, browserRequestHandler } = require('../document-demo-browser');
const mongoose = require('mongoose').default;
const tenant = 'a'.repeat(24), app = 'b'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
let original: NodeJS.ProcessEnv;
beforeEach(() => {
  original = { ...process.env }; delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  Object.assign(process.env, { NODE_ENV: 'development', DOCUMENT_DEMO_BROWSER_ENABLED: 'true', DOCUMENT_STAGING_FIXTURE_APPROVED: 'true',
    DOCUMENT_DEMO_BRIDGE_KEY: 'a'.repeat(64), AI_OWNER_UIDS: 'owner', OPENAI_API_KEY: '', LANGSMITH_API_KEY: '', DOCUMENT_UPLOADS_ENABLED: 'true',
    DOCUMENT_EXTRACTION_ENABLED: 'true', AI_CLASSIFICATION_ENABLED: 'false', AI_REVIEW_JOBS_ENABLED: 'false', AI_EMBEDDINGS_ENABLED: 'false',
    AI_DOCUMENT_EMBEDDINGS_ENABLED: 'false', AI_DOCUMENT_SEARCH_ENABLED: 'false', AI_SEMANTIC_SEARCH_ENABLED: 'false', DOCUMENT_CLEANUP_ENABLED: 'false',
    DOCUMENT_RECOVERY_ENABLED: 'false', AI_TRACE_EXPORT_ENABLED: 'false', LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false' });
  mongoose.connection.db = database;
  fixture.mockReset().mockReturnValue({ _id: tenant, apps: [{ _id: app }], documentDemoFixture: 'marker', documentDemoActorHash: 'hash' });
  prepared.mockReset().mockResolvedValue({ appId: app }); exists.mockReset().mockResolvedValue(null);
  owned.mockReset().mockResolvedValue({ tenantId: tenant, appId: app, filename: 'staging-login-notes.md', sha256: createHash('sha256').update('sample').digest('hex') });
  for (const service of [upload, complete, cancel, list, extract]) service.mockReset().mockResolvedValue({});
  authenticate.mockReset().mockResolvedValue('owner');
  cleanup.mockReset().mockResolvedValue({ cleaned: true });
});
afterEach(() => { process.env = original; });
it('fails closed if a provider key, AI flag or production runtime is present', () => {
  expect(() => assertBrowserPolicy()).not.toThrow();
  for (const [key, value] of [['OPENAI_API_KEY', 'must-not-be-used'], ['AI_EMBEDDINGS_ENABLED', 'true'], ['NODE_ENV', 'production'], ['DOCUMENT_DEMO_BRIDGE_KEY', 'weak']]) {
    const previous = process.env[key]; process.env[key] = value;
    expect(() => assertBrowserPolicy()).toThrow('UNSAFE_LOCAL_DEMO_POLICY'); process.env[key] = previous;
  }
});
it('accepts only fixed setup/upload/status and scoped document actions', () => {
  for (const input of [{ action: 'search' }, { action: 'embed' }, { action: 'extract', documentId: id, tenantId: tenant }, { action: 'upload', appId: app }]) expect(demoBrowserInput.safeParse(input).success).toBe(false);
});
it('prepares only an authenticated allowlisted owner in the test database', async () => {
  await dispatchBrowserDemo('owner', { action: 'setup' }, 16777216);
  expect(prepared).toHaveBeenCalledWith(database, 'owner', 16777216);
  await expect(dispatchBrowserDemo('other', { action: 'setup' }, 16777216)).rejects.toThrow('DEMO_OWNER_REQUIRED');
  mongoose.connection.db = { databaseName: 'appalert' };
  await expect(dispatchBrowserDemo('owner', { action: 'setup' }, 16777216)).rejects.toThrow('ISOLATED_DATABASE_REQUIRED');
  expect(prepared).toHaveBeenCalledTimes(1);
});
it('creates a grant only for the tiny fixed sample and refuses an existing draft', async () => {
  await dispatchBrowserDemo('owner', { action: 'upload' }, 16777216);
  expect(upload).toHaveBeenCalledWith('owner', expect.objectContaining({ appId: app, filename: 'staging-login-notes.md', sizeBytes: 6, contentType: 'text/markdown' }));
  exists.mockResolvedValue({ _id: id });
  await expect(dispatchBrowserDemo('owner', { action: 'upload' }, 16777216)).rejects.toThrow('DEMO_UPLOAD_ALREADY_ATTEMPTED');
  expect(upload).toHaveBeenCalledTimes(1);
});
it('reuses completion/cancellation and extracts only the approved document', async () => {
  for (const action of ['complete', 'cancel', 'extract']) await dispatchBrowserDemo('owner', { action, documentId: id }, 16777216);
  expect(complete).toHaveBeenCalledWith('owner', id); expect(cancel).toHaveBeenCalledWith('owner', id);
  expect(extract).toHaveBeenCalledWith(expect.any(Number), undefined, undefined, { tenantId: tenant, appId: app, documentId: id });
});
it('refuses foreign scope or changed content before extraction', async () => {
  owned.mockResolvedValueOnce({ tenantId: tenant, appId: 'f'.repeat(24) });
  await expect(dispatchBrowserDemo('owner', { action: 'extract', documentId: id }, 16777216)).rejects.toThrow('DEMO_DOCUMENT_SCOPE_REQUIRED');
  owned.mockResolvedValueOnce({ tenantId: tenant, appId: app, filename: 'staging-login-notes.md', sha256: 'bad' });
  await expect(dispatchBrowserDemo('owner', { action: 'extract', documentId: id }, 16777216)).rejects.toThrow('DEMO_FIXED_SOURCE_REQUIRED');
  expect(extract).not.toHaveBeenCalled();
});
it('requires the exact host/origin and private bridge key before session verification', async () => {
  const handle = browserRequestHandler(16777216);
  for (const headers of [{ host: 'evil.example' }, { origin: 'https://evil.example' }, { 'x-demo-key': 'b'.repeat(64) }]) {
    const req = Object.assign(Readable.from([Buffer.from('{"action":"setup"}')]), { method: 'POST', url: '/demo', headers: {
      host: '127.0.0.1:4319', origin: 'http://localhost:8000', 'x-demo-key': 'a'.repeat(64), 'content-type': 'application/json', ...headers } });
    const res = { writeHead: jest.fn(), end: jest.fn() }; await handle(req, res);
    expect(res.writeHead.mock.calls[0][0]).toBe(403);
  }
  expect(authenticate).not.toHaveBeenCalled(); expect(prepared).not.toHaveBeenCalled();
});
it('verifies the session and enforces body bounds before dispatching a write', async () => {
  const handle = browserRequestHandler(16777216);
  const req = Object.assign(Readable.from([Buffer.from('x'.repeat(2049))]), { method: 'POST', url: '/demo', headers: {
    host: '127.0.0.1:4319', origin: 'http://localhost:8000', 'x-demo-key': 'a'.repeat(64), 'content-type': 'application/json', authorization: 'Bearer synthetic' } });
  const res = { writeHead: jest.fn(), end: jest.fn() }; await handle(req, res);
  expect(authenticate).toHaveBeenCalledWith({ authorization: 'Bearer synthetic' });
  expect(res.writeHead.mock.calls[0][0]).toBe(413); expect(prepared).not.toHaveBeenCalled();
});
it('routes exact cleanup through the same local owner guard, including setup-only cleanup', async () => {
  await dispatchBrowserDemo('owner', { action: 'cleanup', documentId: id }, 16777216);
  expect(cleanup).toHaveBeenCalledWith(database, 'owner', id);
  await dispatchBrowserDemo('owner', { action: 'cleanup' }, 16777216);
  expect(cleanup).toHaveBeenLastCalledWith(database, 'owner', undefined);
  await expect(dispatchBrowserDemo('foreign', { action: 'cleanup', documentId: id }, 16777216)).rejects.toThrow('DEMO_OWNER_REQUIRED');
  expect(cleanup).toHaveBeenCalledTimes(2);
});
export {};
