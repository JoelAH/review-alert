const docs = { find: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn(), exists: jest.fn() };
const sets = { create: jest.fn(), find: jest.fn(), deleteOne: jest.fn(), updateOne: jest.fn() };
const users = { find: jest.fn(), findOne: jest.fn() };
jest.mock('@libs/models/knowledge-document', () => ({ KnowledgeDocumentModel: docs, DocumentChunkSetModel: sets }));
jest.mock('@libs/models/user', () => ({ UserModel: users }));
const { processDocumentExtractions, pruneUnpublishedChunkSets } = require('../ingestion');
const { objectKeys } = require('../storage');
const { EXTRACTION_PROFILE, ExtractionError } = require('../extraction-contract');
const tenant = '1'.repeat(24), app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const sha256 = '0'.repeat(64);
const query = (rows: unknown) => ({ sort: () => ({ limit: () => ({ lean: async () => rows }) }) });
let original: NodeJS.ProcessEnv, doc: any, store: any, extract: jest.Mock;
beforeEach(() => {
  original = { ...process.env }; process.env.DOCUMENT_EXTRACTION_ENABLED = 'true';
  doc = { _id: id, tenantId: tenant, appId: app, ...objectKeys(tenant, app, id), storageBucket: 'test-private-bucket',
    checksumSha256: Buffer.from(sha256, 'hex').toString('base64'), sha256, state: 'uploaded_unverified', sizeBytes: 4,
    filename: 'test.md', contentType: 'text/markdown', revision: 1 };
  docs.find.mockReset().mockReturnValue(query([doc]));
  docs.findOneAndUpdate.mockReset().mockReturnValue({ lean: async () => doc });
  docs.updateOne.mockReset().mockResolvedValue({ modifiedCount: 1 }); docs.exists.mockReset().mockResolvedValue({ _id: id });
  sets.create.mockReset().mockResolvedValue({}); sets.find.mockReset().mockReturnValue(query([]));
  sets.deleteOne.mockReset().mockResolvedValue({}); sets.updateOne.mockReset().mockResolvedValue({});
  users.find.mockReset().mockReturnValue({ select: () => ({ lean: async () => [{ _id: tenant, apps: [{ _id: app }] }] }) });
  users.findOne.mockReset().mockReturnValue({ select: () => ({ lean: async () => ({ apps: [{ _id: app }] }) }) });
  store = { config: { bucket: 'test-private-bucket' }, verify: jest.fn().mockResolvedValue(undefined), read: jest.fn().mockResolvedValue(Buffer.from('test')) };
  extract = jest.fn().mockResolvedValue({ profile: EXTRACTION_PROFILE, pageCount: 0, emptyPages: [], textBytes: 4,
    chunks: [{ ordinal: 0, text: 'test', sha256 }] });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { process.env = original; });
const run = () => processDocumentExtractions(Date.now() + 95000, store, extract);
it('does nothing when disabled, without touching DB or storage', async () => {
  process.env.DOCUMENT_EXTRACTION_ENABLED = 'false';
  expect(await run()).toEqual({ chunked: 0, failed: 0 });
  expect(users.find).not.toHaveBeenCalled(); expect(store.read).not.toHaveBeenCalled();
});
it('restricts candidates to current allowlisted owners and authorized applications', async () => {
  await run();
  expect(users.find).toHaveBeenCalledWith({ uid: { $in: ['firebase-owner'] } });
  expect(docs.find.mock.calls[0][0].$and[0]).toEqual({ $or: [{ tenantId: tenant, appId: { $in: [app] } }] });
});
it('adds an internal exact-document scope without replacing owner authorization', async () => {
  await processDocumentExtractions(Date.now() + 95000, store, extract, { tenantId: tenant, appId: app, documentId: id });
  expect(docs.find.mock.calls[0][0]).toMatchObject({ _id: id, tenantId: tenant, appId: app,
    $and: expect.arrayContaining([{ $or: [{ tenantId: tenant, appId: { $in: [app] } }] }]) });
});
it('reads the immutable verified source and atomically publishes a citeable chunk set', async () => {
  expect(await run()).toEqual({ chunked: 1, failed: 0 });
  expect(store.read).toHaveBeenCalledWith(doc.verifiedKey, expect.objectContaining({ checksumSha256: doc.checksumSha256 }));
  expect(extract).toHaveBeenCalledWith(Buffer.from('test'), 'markdown');
  expect(sets.create).toHaveBeenCalledWith(expect.objectContaining({ tenantId: tenant, appId: app, documentId: id, sourceSha256: sha256, profile: EXTRACTION_PROFILE }));
  const [fence, update] = docs.updateOne.mock.calls[0];
  expect(fence).toMatchObject({ _id: id, tenantId: tenant, state: 'extracting', leaseToken: expect.any(String), leaseUntil: { $gt: expect.any(Date) } });
  expect(update.$set).toMatchObject({ state: 'chunked', chunkCount: 1, chunkSetId: fence.leaseToken });
});
it('does not parse when another worker won the claim', async () => {
  docs.findOneAndUpdate.mockReturnValue({ lean: async () => null });
  await run(); expect(extract).not.toHaveBeenCalled();
});
it('refuses work if app ownership was removed before or during extraction', async () => {
  users.findOne.mockReturnValueOnce({ select: () => ({ lean: async () => null }) });
  await run(); expect(store.read).not.toHaveBeenCalled();
  users.findOne.mockReturnValueOnce({ select: () => ({ lean: async () => ({ apps: [{ _id: app }] }) }) })
    .mockReturnValueOnce({ select: () => ({ lean: async () => null }) });
  await run(); expect(sets.create).not.toHaveBeenCalled();
});
it('does not publish cancelled or expired work after the parser completes', async () => {
  docs.exists.mockResolvedValue(null);
  await run(); expect(sets.create).not.toHaveBeenCalled();
});
it('includes the processing generation in extraction claims and publication fences', async () => {
  doc.processingVersion = 4;
  await run();
  expect(docs.findOneAndUpdate.mock.calls[0][0].processingVersion).toBe(4);
  expect(docs.exists.mock.calls[0][0].processingVersion).toBe(4);
  expect(docs.updateOne.mock.calls[0][0].processingVersion).toBe(4);
});
it('cannot resurrect a document cancelled between chunk storage and publication', async () => {
  docs.updateOne.mockResolvedValue({ modifiedCount: 0 });
  expect(await run()).toEqual({ chunked: 0, failed: 0 });
  expect(sets.create).toHaveBeenCalledTimes(1); // Unpublished set is pruned later.
});
it('checks stored object scope and source checksum before parsing', async () => {
  doc.verifiedKey = 'documents/other-tenant/source';
  expect(await run()).toEqual({ chunked: 0, failed: 1 });
  expect(store.read).not.toHaveBeenCalled(); expect(extract).not.toHaveBeenCalled();
});
it('records a safe extraction failure without releasing quota or exposing source details', async () => {
  extract.mockRejectedValue(new ExtractionError('DOCUMENT_ENCRYPTED'));
  expect(await run()).toEqual({ chunked: 0, failed: 1 });
  expect(docs.updateOne.mock.calls[0][1].$set).toMatchObject({ state: 'extraction_failed', extractionError: 'DOCUMENT_ENCRYPTED' });
  expect(sets.create).not.toHaveBeenCalled();
});
it('retries temporary I/O errors on a later schedule without leaking exception details', async () => {
  store.read.mockRejectedValueOnce(new Error('private S3 URL with credentials'));
  expect(await run()).toEqual({ chunked: 0, failed: 1 });
  expect(docs.updateOne.mock.calls[0][1].$set).toMatchObject({ state: 'uploaded_unverified', extractionError: 'DOCUMENT_UNAVAILABLE' });
  expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('credentials');
});
it('recovers expired claims but caps retries after three abandoned attempts', async () => {
  doc.state = 'extracting'; doc.leaseToken = 'previous'; doc.extractionAttempts = 2;
  await run();
  expect(docs.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ leaseToken: 'previous', leaseUntil: { $lt: expect.any(Date) } });
  extract.mockClear(); doc.extractionAttempts = 3;
  await run(); expect(extract).not.toHaveBeenCalled();
  expect(docs.updateOne.mock.calls.at(-1)[1].$set.state).toBe('extraction_failed');
});
it('does not start a file without enough time left for a bounded extraction', async () => {
  await processDocumentExtractions(Date.now() + 40000, store, extract);
  expect(store.read).not.toHaveBeenCalled();
});
it('prunes old unpublished sets but retains active results and rotates checks', async () => {
  sets.find.mockReturnValue(query([{ _id: 'orphan', tenantId: tenant, documentId: id }, { _id: 'active', tenantId: tenant, documentId: id }]));
  docs.exists.mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: id });
  await pruneUnpublishedChunkSets(Date.now() + 10000);
  expect(sets.deleteOne).toHaveBeenCalledTimes(1);
  expect(sets.deleteOne).toHaveBeenCalledWith({ _id: 'orphan', tenantId: tenant }, { maxTimeMS: 1000 });
  expect(sets.updateOne).toHaveBeenCalledWith({ _id: 'active', tenantId: tenant }, { $set: { pruneCheckedAt: expect.any(Date) } }, { maxTimeMS: 1000 });
});
export {};
