const docs = { find: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn(), exists: jest.fn(), deleteMany: jest.fn() };
const quotas = { find: jest.fn(), updateOne: jest.fn() }, windows = { deleteMany: jest.fn() };
const release = jest.fn();
const chunks = { deleteMany: jest.fn().mockResolvedValue({}) };
const vectors = { deleteMany: jest.fn().mockResolvedValue({}) };
jest.mock('@libs/models/knowledge-document', () => ({ KnowledgeDocumentModel: docs, DocumentQuotaModel: quotas, DocumentWindowModel: windows, DocumentChunkSetModel: chunks, DocumentVectorModel: vectors }));
jest.mock('../ingestion', () => ({ pruneUnpublishedChunkSets: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../embeddings', () => ({ pruneDocumentVectors: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../drafts', () => ({ releaseQuota: release }));
const { cleanupDocumentUploads } = require('../cleanup');
const { objectKeys } = require('../storage');
const tenant = '1'.repeat(24), app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const query = (rows: unknown) => ({ sort: () => ({ limit: () => ({ lean: async () => rows }) }) });
let original: NodeJS.ProcessEnv, store: any, doc: any;
beforeEach(() => {
  original = { ...process.env }; process.env.DOCUMENT_CLEANUP_ENABLED = 'true';
  doc = { _id: id, tenantId: tenant, appId: app, ...objectKeys(tenant, app, id), storageBucket: 'test-private-bucket',
    checksumSha256: Buffer.alloc(32).toString('base64'), state: 'cancel_requested', sizeBytes: 100 };
  docs.find.mockReset().mockReturnValue(query([doc]));
  docs.findOneAndUpdate.mockReset().mockReturnValue({ lean: async () => doc });
  docs.updateOne.mockReset().mockResolvedValue({}); docs.exists.mockReset().mockResolvedValue(null); docs.deleteMany.mockReset().mockResolvedValue({});
  quotas.find.mockReset().mockReturnValue(query([])); quotas.updateOne.mockReset().mockResolvedValue({}); windows.deleteMany.mockReset().mockResolvedValue({});
  release.mockReset().mockResolvedValue({});
  store = { config: { bucket: 'test-private-bucket' }, verify: jest.fn().mockResolvedValue(undefined), remove: jest.fn().mockResolvedValue(undefined) };
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { process.env = original; });
it('is inert when cleanup is disabled', async () => {
  process.env.DOCUMENT_CLEANUP_ENABLED = 'false';
  expect(await cleanupDocumentUploads(Date.now() + 10000, store)).toEqual({ cleaned: 0, orphansReleased: 0 });
  expect(docs.find).not.toHaveBeenCalled();
});
it('deletes pending and verified objects before releasing quota and marking cleanup complete', async () => {
  expect(await cleanupDocumentUploads(Date.now() + 10000, store)).toMatchObject({ cleaned: 1 });
  expect(store.remove.mock.calls.map((args: any[]) => args[0])).toEqual([doc.uploadKey, doc.verifiedKey]);
  expect(store.remove.mock.invocationCallOrder[1]).toBeLessThan(release.mock.invocationCallOrder[0]);
  expect(chunks.deleteMany).toHaveBeenCalledWith({ documentId: id, tenantId: tenant }, { maxTimeMS: 1000 });
  expect(vectors.deleteMany).toHaveBeenCalledWith({ documentId: id, tenantId: tenant }, { maxTimeMS: 1000 });
  expect(release).toHaveBeenCalledWith(tenant, id, 100);
});
it('holds quota if derived text deletion fails', async () => {
  chunks.deleteMany.mockRejectedValueOnce(new Error('DB unavailable'));
  expect(await cleanupDocumentUploads(Date.now() + 10000, store)).toMatchObject({ cleaned: 0 });
  expect(release).not.toHaveBeenCalled();
});
it('holds quota if vector deletion fails', async () => {
  vectors.deleteMany.mockRejectedValueOnce(new Error('DB unavailable'));
  expect(await cleanupDocumentUploads(Date.now() + 10000, store)).toMatchObject({ cleaned: 0 });
  expect(release).not.toHaveBeenCalled();
});
it('keeps quota reserved and schedules retry on storage failure', async () => {
  store.remove.mockRejectedValue(new Error('private S3 details'));
  expect(await cleanupDocumentUploads(Date.now() + 10000, store)).toMatchObject({ cleaned: 0 });
  expect(release).not.toHaveBeenCalled(); expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('private');
});
it('never deletes keys outside the derived document scope', async () => {
  doc.verifiedKey = 'documents/another-tenant/secret';
  await cleanupDocumentUploads(Date.now() + 10000, store);
  expect(store.remove).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
});
it('releases old ambiguous-create orphans only if the owned document is confirmed absent', async () => {
  docs.find.mockReturnValue(query([]));
  quotas.find.mockReturnValue(query([{ _id: tenant, reservations: { [id]: { bytes: 100, createdAt: new Date(0) } } }]));
  expect(await cleanupDocumentUploads(Date.now() + 10000, store)).toMatchObject({ orphansReleased: 1 });
  docs.exists.mockResolvedValue({ _id: id }); release.mockClear();
  await cleanupDocumentUploads(Date.now() + 10000, store); expect(release).not.toHaveBeenCalled();
});
it('does not start cleanup object work after its bounded deadline', async () => {
  await cleanupDocumentUploads(Date.now(), store); expect(store.remove).not.toHaveBeenCalled();
});
export {};
