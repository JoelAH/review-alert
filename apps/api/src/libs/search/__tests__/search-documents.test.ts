const authorize = jest.fn(), retrieve = jest.fn(), ready = jest.fn(), embed = jest.fn(), exists = jest.fn();
jest.mock('../retrieve-documents', () => ({ ...jest.requireActual('../retrieve-documents'), authorizeDocumentSearch: authorize, retrieveDocuments: retrieve }));
jest.mock('../document-vector-index', () => ({ assertDocumentIndexReady: ready }));
jest.mock('../query-embedding', () => ({ ...jest.requireActual('../query-embedding'), embedSearchQuery: embed }));
jest.mock('@libs/models/knowledge-document', () => ({ KnowledgeDocumentModel: { exists } }));
const { searchDocuments } = require('../search-documents');
const tenant = '1'.repeat(24), app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const { RequestError } = require('@libs/security/auth');
const input = { appIds: [app], query: 'Known login issues?' };
let original: NodeJS.ProcessEnv;
beforeEach(() => {
  original = { ...process.env };
  authorize.mockReset().mockResolvedValue(tenant); ready.mockReset().mockResolvedValue(undefined);
  retrieve.mockReset().mockResolvedValue([{ documentId: id }]);
  embed.mockReset().mockResolvedValue({ vector: Array(512).fill(0.01), embeddingCacheHit: false });
  exists.mockReset().mockReturnValue({ maxTimeMS: async () => ({ _id: id }) });
});
afterEach(() => { process.env = original; });
const run = (request: unknown = input) => searchDocuments('firebase-owner', request, Date.now() + 28000);
it('authorizes, confirms ready data/index, then embeds and hydrates documents', async () => {
  expect(await run()).toMatchObject({ chunks: [{ documentId: id }], complete: false, mode: 'semantic', embeddingCacheHit: false });
  expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(ready.mock.invocationCallOrder[0]);
  expect(ready.mock.invocationCallOrder[0]).toBeLessThan(embed.mock.invocationCallOrder[0]);
  expect(embed).toHaveBeenCalledWith(expect.objectContaining({ actorUid: 'firebase-owner', tenantId: tenant, appIds: [app] }),
    expect.objectContaining({ text: input.query }), 'documents');
  expect(retrieve).toHaveBeenCalledWith('firebase-owner', expect.objectContaining({ appIds: [app], queryVector: expect.any(Array) }));
});
it.each([{ tenantId: tenant }, { queryVector: [1] }, { profileId: 'wrong' }, { documentIds: ['bad'] }, { query: '' }])
  ('rejects untrusted scope or invalid input before DB/provider calls: %j', async override => {
    await expect(run({ ...input, ...override })).rejects.toMatchObject({ statusCode: 400 });
    expect(authorize).not.toHaveBeenCalled(); expect(embed).not.toHaveBeenCalled();
  });
it('rejects bad score configuration, oversized questions and short deadlines before spending', async () => {
  process.env.AI_DOCUMENT_SEARCH_MIN_SCORE = 'invalid'; await expect(run()).rejects.toMatchObject({ code: 'AI_CONFIGURATION' });
  delete process.env.AI_DOCUMENT_SEARCH_MIN_SCORE;
  await expect(run({ ...input, query: '漢'.repeat(800) })).rejects.toMatchObject({ statusCode: 400 });
  await expect(searchDocuments('firebase-owner', input, Date.now() + 3000)).rejects.toMatchObject({ code: 'AI_TIME_BUDGET' });
  expect(embed).not.toHaveBeenCalled();
});
it('does not spend on foreign scope, unavailable index or no embedded documents', async () => {
  authorize.mockRejectedValueOnce(new RequestError('App access denied', 403));
  await expect(run()).rejects.toMatchObject({ statusCode: 403 });
  ready.mockRejectedValueOnce(new RequestError('Document search is unavailable', 503));
  await expect(run()).rejects.toMatchObject({ statusCode: 503 });
  exists.mockReturnValue({ maxTimeMS: async () => null });
  expect(await run()).toMatchObject({ chunks: [], complete: false }); expect(embed).not.toHaveBeenCalled();
});
it('repeats live retrieval on query cache hits and preserves document restrictions', async () => {
  embed.mockResolvedValue({ vector: Array(512).fill(0.01), embeddingCacheHit: true });
  const request = { ...input, documentIds: [id] };
  await run(request); await run(request);
  expect(authorize).toHaveBeenCalledTimes(2); expect(retrieve).toHaveBeenCalledTimes(2);
  expect(retrieve.mock.calls[0][1].documentIds).toEqual([id]);
});
it('forwards an internal guarded provider without accepting it from request JSON', async () => {
  const provider = jest.fn();
  await searchDocuments('firebase-owner', input, Date.now() + 28000, provider);
  expect(embed).toHaveBeenCalledWith(expect.any(Object), expect.any(Object), 'documents', provider);
  await expect(run({ ...input, embed: provider })).rejects.toMatchObject({ statusCode: 400 });
});
export {};
