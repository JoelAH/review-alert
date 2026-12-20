import mongoose from 'mongoose';
import { prepareDocumentIndex, indexApplySettings, main } from '../document-staging-setup';
import { DOCUMENT_VECTOR_INDEX, documentVectorIndexDefinition } from '../../libs/search/document-vector-index';
const env = { DOCUMENT_STAGING_INDEX_APPROVED: 'true', DOCUMENT_STAGING_CAPACITY_REVIEWED: 'true', DOCUMENT_STAGING_CHECK_ENABLED: 'true',
  DOCUMENT_STAGING_DB_URI: 'mongodb://localhost/appalert_test', DOCUMENT_BUCKET_NAME: 'appreviewquest-docs-123456789012-us-east-1-dev',
  DOCUMENT_BUCKET_REGION: 'us-east-1', DOCUMENT_BUCKET_OWNER: '123456789012', AI_EMBEDDING_MAX_DB_BYTES: '1000000' };
let db: any, collection: any;
beforeEach(() => {
  collection = { listSearchIndexes: jest.fn().mockReturnValue({ toArray: async () => [] }), countDocuments: jest.fn().mockResolvedValue(0), createSearchIndex: jest.fn().mockResolvedValue(DOCUMENT_VECTOR_INDEX) };
  db = { databaseName: 'appalert_test', command: jest.fn().mockResolvedValue({ dataSize: 1000, indexSize: 1000 }),
    listCollections: jest.fn().mockReturnValue({ toArray: async () => [] }), collection: jest.fn().mockReturnValue(collection), createCollection: jest.fn().mockResolvedValue({}) };
  jest.spyOn(mongoose, 'createConnection'); jest.spyOn(console, 'log').mockImplementation(() => {});
});
it('prints an offline review plan, rejecting absent/ambiguous execution modes', async () => {
  expect(await main(['--plan'])).toMatchObject({ applied: false, modelApiCalls: 0, cors: { default: 'false', newResources: 0 } });
  await expect(main([])).rejects.toThrow('EXPLICIT_MODE_REQUIRED');
  await expect(main(['--apply-index'])).rejects.toThrow('EXPLICIT_MODE_REQUIRED');
  expect(mongoose.createConnection).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
});
it('requires approval, capacity review, exact isolated configuration and an allocation before connecting', () => {
  expect(indexApplySettings(env).ceiling).toBe(1000000);
  for (const key of ['DOCUMENT_STAGING_INDEX_APPROVED', 'DOCUMENT_STAGING_CAPACITY_REVIEWED']) {
    expect(() => indexApplySettings({ ...env, [key]: 'false' })).toThrow('EXPLICIT_INDEX_APPROVAL_REQUIRED');
  }
  expect(() => indexApplySettings({ ...env, AI_EMBEDDING_MAX_DB_BYTES: '' })).toThrow('EXPLICIT_STORAGE_ALLOCATION_REQUIRED');
  expect(() => indexApplySettings({ ...env, DOCUMENT_STAGING_DB_URI: 'mongodb://localhost/appalert' })).toThrow('ISOLATED_DATABASE_REQUIRED');
  expect(mongoose.createConnection).not.toHaveBeenCalled();
});
it('cannot touch another database or create anything without confirmed storage headroom', async () => {
  db.databaseName = 'appalert'; await expect(prepareDocumentIndex(db, 1000000)).rejects.toThrow('ISOLATED_DATABASE_REQUIRED');
  expect(db.command).not.toHaveBeenCalled();
  db.databaseName = 'appalert_test'; db.command.mockResolvedValue({ dataSize: 700000, indexSize: 0 });
  expect(await prepareDocumentIndex(db, 1000000)).toMatchObject({ errorCode: 'STORAGE_HEADROOM_REQUIRED', indexSubmissionAttempted: false });
  expect(db.createCollection).not.toHaveBeenCalled(); expect(collection.createSearchIndex).not.toHaveBeenCalled();
});
it('creates only the fixed empty collection/index and reports submission rather than readiness', async () => {
  expect(await prepareDocumentIndex(db, 1000000)).toMatchObject({ collectionCreated: true, indexCreationConfirmed: true, indexState: 'submitted-not-yet-verified', modelApiCalls: 0 });
  expect(db.createCollection).toHaveBeenCalledWith('knowledge_vectors', { maxTimeMS: 3000 });
  expect(collection.createSearchIndex).toHaveBeenCalledWith({ name: DOCUMENT_VECTOR_INDEX, type: 'vectorSearch', definition: documentVectorIndexDefinition() });
  expect(global.fetch).not.toHaveBeenCalled();
});
it('leaves a matching existing index alone, including one still building', async () => {
  db.listCollections.mockReturnValue({ toArray: async () => [{ name: 'knowledge_vectors' }] });
  collection.listSearchIndexes.mockReturnValue({ toArray: async () => [{ name: DOCUMENT_VECTOR_INDEX, type: 'vectorSearch',
    status: 'BUILDING', queryable: false, latestDefinition: documentVectorIndexDefinition() }] });
  expect(await prepareDocumentIndex(db, 1000000)).toMatchObject({ existingIndex: true, indexState: 'not-ready' });
  expect(collection.createSearchIndex).not.toHaveBeenCalled(); expect(db.createCollection).not.toHaveBeenCalled();
});
it('refuses to replace a mismatched index or index an unreviewed nonempty collection', async () => {
  db.listCollections.mockReturnValue({ toArray: async () => [{ name: 'knowledge_vectors' }] });
  collection.listSearchIndexes.mockReturnValueOnce({ toArray: async () => [{ name: DOCUMENT_VECTOR_INDEX, type: 'search', latestDefinition: {} }] });
  expect(await prepareDocumentIndex(db, 1000000)).toMatchObject({ errorCode: 'EXISTING_INDEX_MISMATCH' });
  collection.countDocuments.mockResolvedValueOnce(1);
  expect(await prepareDocumentIndex(db, 1000000)).toMatchObject({ errorCode: 'NONEMPTY_COLLECTION_REQUIRES_REVIEW' });
  expect(collection.createSearchIndex).not.toHaveBeenCalled();
});
it('records an ambiguous submission and does not retry, delete or expose raw service errors', async () => {
  collection.createSearchIndex.mockRejectedValue(new Error('secret URI and credentials'));
  const report = await prepareDocumentIndex(db, 1000000);
  expect(report).toMatchObject({ indexSubmissionAttempted: true, indexCreationConfirmed: false, errorCode: 'STAGING_INDEX_SETUP_FAILED' });
  expect(collection.createSearchIndex).toHaveBeenCalledTimes(1); expect(JSON.stringify(report)).not.toContain('secret');
});
