import { createHash } from 'node:crypto';
import { cleanupDemoFixture } from '../document-demo-cleanup';
import { fixtureForActor } from '../document-demo-launcher';
import { DOCUMENT_DEMO } from '../document-staging';
import { objectKeys } from '../../libs/documents/storage';
const uid = 'synthetic-owner', id = '11111111-1111-4111-8111-111111111111';
function state() {
  const fixture = fixtureForActor(uid), now = new Date(), tenant = String(fixture._id), app = String(fixture.apps[0]._id);
  let owner: any = fixture;
  const parent: any = { _id: id, tenantId: fixture._id, appId: fixture.apps[0]._id, filename: DOCUMENT_DEMO.filename,
    contentType: 'text/markdown', sizeBytes: Buffer.byteLength(DOCUMENT_DEMO.text), revision: 1, state: 'cancel_requested',
    checksumSha256: createHash('sha256').update(DOCUMENT_DEMO.text).digest('base64'), uploadExpiresAt: new Date(+now - 7200000),
    ...objectKeys(tenant, app, id), storageBucket: 'appreviewquest-docs-123456789012-us-east-1-dev' };
  const quota: any = { _id: fixture._id, count: 1, bytes: parent.sizeBytes, reservations: { [id]: { bytes: parent.sizeBytes } } };
  const users = { findOne: jest.fn(async () => owner), deleteOne: jest.fn(async () => { owner = null; return { deletedCount: 1 }; }), countDocuments: jest.fn(async () => owner ? 1 : 0) };
  const parents = { findOne: jest.fn(async () => parent), countDocuments: jest.fn(async () => 0), updateOne: jest.fn(async (_filter: any, update: any) => {
    Object.assign(parent, update.$set || {}); for (const key of Object.keys(update.$unset || {})) delete parent[key]; return { matchedCount: 1, modifiedCount: 1 };
  }) };
  const quotas = { findOne: jest.fn(async () => quota), updateOne: jest.fn(async () => { quota.count = 0; quota.bytes = 0; quota.reservations = {}; }), deleteOne: jest.fn(async () => ({})) };
  const vectors = { countDocuments: jest.fn(async () => 0), deleteMany: jest.fn(async () => ({})) };
  const chunks = { countDocuments: jest.fn(async () => 0), deleteMany: jest.fn(async () => ({})) };
  const empty = { countDocuments: jest.fn(async () => 0) }, windows = { deleteMany: jest.fn(async () => ({})) };
  const collections = { users, knowledge_documents: parents, document_quotas: quotas, knowledge_vectors: vectors,
    knowledge_chunk_sets: chunks, document_upload_windows: windows, reviews: empty, quests: empty, subscriptions: empty };
  const db: any = { databaseName: 'appalert_test', collection: jest.fn((name: string) => {
    if (!(name in collections)) throw new Error(`Unexpected collection: ${name}`); return collections[name];
  }) };
  const store: any = { config: { bucket: parent.storageBucket, region: 'us-east-1', owner: '123456789012' }, verify: jest.fn(async () => {}), remove: jest.fn(async () => {}) };
  return { db, fixture, now, parent, quota, users, parents, quotas, vectors, chunks, empty, windows, store };
}
it('waits for grant expiry plus the existing grace period without any deletion', async () => {
  const s = state(); s.parent.uploadExpiresAt = s.now;
  expect(await cleanupDemoFixture(s.db, uid, id, s.store, s.now)).toMatchObject({ cleaned: false, waitingUntil: new Date(+s.now + 3600000).toISOString() });
  expect(s.store.remove).not.toHaveBeenCalled(); expect(s.users.deleteOne).not.toHaveBeenCalled(); expect(s.parents.updateOne).not.toHaveBeenCalled();
});
it('deletes only exact S3 keys and scoped derivatives before releasing quota and removing the fixture user', async () => {
  const s = state(); expect(await cleanupDemoFixture(s.db, uid, id, s.store, s.now)).toMatchObject({ cleaned: true, identityRemoved: true, spendingRecordsRetained: true });
  expect(s.store.remove.mock.calls).toEqual([[s.parent.uploadKey], [s.parent.verifiedKey]]);
  const scope = { tenantId: s.fixture._id, appId: s.fixture.apps[0]._id, documentId: id };
  expect(s.vectors.deleteMany).toHaveBeenCalledWith(scope, expect.any(Object)); expect(s.chunks.deleteMany).toHaveBeenCalledWith(scope, expect.any(Object));
  expect(s.chunks.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(s.quotas.updateOne.mock.invocationCallOrder[0]);
  expect(s.quotas.updateOne.mock.invocationCallOrder[0]).toBeLessThan(s.users.deleteOne.mock.invocationCallOrder[0]);
  expect(s.users.deleteOne).toHaveBeenCalledWith(s.fixture, expect.any(Object));
  expect(s.db.collection.mock.calls.map(([name]) => name)).not.toEqual(expect.arrayContaining(['ai_usage', 'document_demo_runs', 'ai_runs']));
  expect(s.parent.state).toBe('cancelled');
});
it('refuses production databases, foreign or edited identities, active documents and spoofed keys', async () => {
  const wrong = state(); wrong.db.databaseName = 'appalert';
  await expect(cleanupDemoFixture(wrong.db, uid, id, wrong.store)).rejects.toThrow('ISOLATED_DATABASE_REQUIRED');
  const edited = state(); edited.users.findOne.mockResolvedValueOnce(edited.fixture).mockResolvedValueOnce(null);
  await expect(cleanupDemoFixture(edited.db, uid, id, edited.store)).rejects.toThrow('EXACT_DEMO_IDENTITY_REQUIRED');
  for (const change of [{ state: 'chunked' }, { uploadKey: 'uploads/foreign/source' }, { sizeBytes: 999 }, { checksumSha256: 'wrong' }]) {
    const s = state(); Object.assign(s.parent, change);
    await expect(cleanupDemoFixture(s.db, uid, id, s.store)).rejects.toThrow(); expect(s.store.remove).not.toHaveBeenCalled(); expect(s.users.deleteOne).not.toHaveBeenCalled();
  }
});
it('stops on unexpected documents or business data instead of broadening cleanup', async () => {
  const s = state(); s.parents.countDocuments.mockResolvedValueOnce(1);
  await expect(cleanupDemoFixture(s.db, uid, id, s.store)).rejects.toThrow('UNEXPECTED_DEMO_DOCUMENTS');
  const other = state(); other.empty.countDocuments.mockResolvedValueOnce(1);
  await expect(cleanupDemoFixture(other.db, uid, id, other.store)).rejects.toThrow('UNEXPECTED_DEMO_DEPENDENCIES');
  expect(s.store.remove).not.toHaveBeenCalled(); expect(other.store.remove).not.toHaveBeenCalled();
});
it('keeps quota and identity when an S3 removal cannot be confirmed', async () => {
  const s = state(); s.store.remove.mockRejectedValueOnce(new Error('secret service detail'));
  await expect(cleanupDemoFixture(s.db, uid, id, s.store)).rejects.toThrow('DEMO_CLEANUP_UNCONFIRMED');
  expect(s.quotas.updateOne).not.toHaveBeenCalled(); expect(s.users.deleteOne).not.toHaveBeenCalled();
});
it('retains identity when derivatives remain after deletion or the quota is nonempty', async () => {
  const s = state(); s.vectors.countDocuments.mockResolvedValueOnce(1);
  await expect(cleanupDemoFixture(s.db, uid, id, s.store)).rejects.toThrow('DEMO_CLEANUP_UNCONFIRMED'); expect(s.users.deleteOne).not.toHaveBeenCalled();
  const quota = state(); quota.parent.quotaReleasedAt = new Date();
  await expect(cleanupDemoFixture(quota.db, uid, id, quota.store)).rejects.toThrow('DEMO_QUOTA_NOT_EMPTY'); expect(quota.users.deleteOne).not.toHaveBeenCalled();
});
it('replays completed cleanup without repeating storage deletes or refunds, preserving tombstones', async () => {
  const s = state(); await cleanupDemoFixture(s.db, uid, id, s.store);
  expect(await cleanupDemoFixture(s.db, uid, id, s.store)).toMatchObject({ cleaned: true });
  expect(s.store.remove).toHaveBeenCalledTimes(2); expect(s.quotas.updateOne).toHaveBeenCalledTimes(1);
  expect(s.parent.quotaReleasedAt).toBeInstanceOf(Date);
});
it('can retire a setup-only fixture only when no document, derivative or quota reservation exists', async () => {
  const s = state(); s.quota.count = 0; s.quota.bytes = 0; s.quota.reservations = {};
  expect(await cleanupDemoFixture(s.db, uid, undefined, s.store)).toMatchObject({ cleaned: true });
  expect(s.store.remove).not.toHaveBeenCalled(); expect(s.parents.updateOne).not.toHaveBeenCalled();
});
