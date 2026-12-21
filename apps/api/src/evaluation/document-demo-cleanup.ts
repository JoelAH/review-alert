import { createHash, randomUUID } from 'node:crypto';
import type { mongo } from 'mongoose';
import { fixtureForActor } from './document-demo-launcher';
import { DOCUMENT_DEMO } from './document-staging';
import { documentStorage, DocumentStorage } from '../libs/documents/storage';
import { assertStoredKeys } from '../libs/documents/uploads';

/** Only called behind the local demo's verified-session/owner/policy checks.
 * No scheduler, prefix-wide S3 deletion, index deletion or usage-ledger reset. */
export async function cleanupDemoFixture(db: mongo.Db, uid: string, documentId?: string,
  storage?: DocumentStorage, now = new Date()) {
  if (db.databaseName !== DOCUMENT_DEMO.database) throw new Error('ISOLATED_DATABASE_REQUIRED');
  if (documentId && !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(documentId)) throw new Error('INVALID_DEMO_DOCUMENT');
  const fixture = fixtureForActor(uid), tenantId = fixture._id, appId = fixture.apps[0]._id;
  const users = db.collection('users'), parents = db.collection<any>('knowledge_documents');
  const owner = await users.findOne({ _id: tenantId }, { maxTimeMS: 1000 });
  if (owner && (!await users.findOne(fixture, { maxTimeMS: 1000 }))) throw new Error('EXACT_DEMO_IDENTITY_REQUIRED');
  const scope = { tenantId, appId }, source = { ...scope, _id: documentId };
  // Refuse unrelated data rather than extending this tool into general cleanup.
  const dependencies: [string, mongo.Filter<mongo.Document>][] = [
    ['reviews', { user: tenantId }], ['quests', { $or: [{ user: tenantId }, { uid }] }], ['subscriptions', { uid }],
  ];
  for (const [collection, filter] of dependencies) if (await db.collection(collection).countDocuments(filter, { limit: 1, maxTimeMS: 1000 })) throw new Error('UNEXPECTED_DEMO_DEPENDENCIES');
  if (await parents.countDocuments({ tenantId, ...(documentId ? { _id: { $ne: documentId } } : {}) }, { limit: 1, maxTimeMS: 1000 })) throw new Error('UNEXPECTED_DEMO_DOCUMENTS');
  const parent = documentId ? await parents.findOne(source, { maxTimeMS: 1000 }) : undefined;
  if (documentId && (!parent || parent.filename !== DOCUMENT_DEMO.filename || parent.contentType !== 'text/markdown' ||
      parent.sizeBytes !== Buffer.byteLength(DOCUMENT_DEMO.text) || parent.revision !== 1 ||
      parent.checksumSha256 !== createHash('sha256').update(DOCUMENT_DEMO.text).digest('base64'))) throw new Error('EXACT_DEMO_DOCUMENT_REQUIRED');
  if (!owner && (!parent || !['cancel_requested', 'cancelled'].includes(parent.state) || !parent.quotaReleasedAt)) throw new Error('DEMO_IDENTITY_REQUIRED');
  if (parent && (!['cancel_requested', 'cancelled'].includes(parent.state))) throw new Error('CANCEL_DEMO_BEFORE_CLEANUP');
  if (parent && !parent.quotaReleasedAt) {
    const expiry = new Date(parent.uploadExpiresAt).getTime();
    if (!Number.isFinite(expiry)) throw new Error('VALID_UPLOAD_EXPIRY_REQUIRED');
    const eligibleAt = new Date(expiry + 3600000);
    if (now < eligibleAt) return { cleaned: false, waitingUntil: eligibleAt.toISOString(), documentId };
    const store = storage || documentStorage();
    if (store.config.bucket !== `appreviewquest-docs-${store.config.owner}-${store.config.region}-dev`) throw new Error('DEDICATED_DEV_BUCKET_REQUIRED');
    const keys = assertStoredKeys(parent, store), token = randomUUID();
    const fence = { ...source, state: parent.state, quotaReleasedAt: { $exists: false } };
    const claimed = await parents.updateOne({ ...fence, $or: [{ cleanupLeaseUntil: { $exists: false } }, { cleanupLeaseUntil: { $lt: now } }] },
      { $set: { cleanupLeaseToken: token, cleanupLeaseUntil: new Date(now.getTime() + 60000) } }, { maxTimeMS: 1000 });
    if (claimed.modifiedCount !== 1) throw new Error('DEMO_CLEANUP_ALREADY_RUNNING');
    try {
      await store.verify();
      await store.remove(keys.uploadKey); await store.remove(keys.verifiedKey);
      const derived = { ...scope, documentId };
      for (const name of ['knowledge_vectors', 'knowledge_chunk_sets']) {
        await db.collection(name).deleteMany(derived, { maxTimeMS: 1000 });
        if (await db.collection(name).countDocuments(derived, { limit: 1, maxTimeMS: 1000 })) throw new Error('DERIVED_CLEANUP_UNCONFIRMED');
      }
      const path = `reservations.${documentId}`;
      await db.collection('document_quotas').updateOne({ _id: tenantId, [`${path}.bytes`]: parent.sizeBytes }, {
        $inc: { count: -1, bytes: -parent.sizeBytes }, $unset: { [path]: '' },
      }, { maxTimeMS: 1000 });
      const saved = await parents.updateOne({ ...fence, cleanupLeaseToken: token, cleanupLeaseUntil: { $gt: new Date() } },
        { $set: { quotaReleasedAt: new Date(), updatedAt: new Date() },
          $unset: { cleanupLeaseToken: '', cleanupLeaseUntil: '', leaseToken: '', leaseUntil: '', embeddingLeaseToken: '', embeddingLeaseUntil: '' } }, { maxTimeMS: 1000 });
      if (saved.modifiedCount !== 1) throw new Error('DEMO_CLEANUP_UNCONFIRMED');
    } catch {
      // Retain identity on uncertainty. Exact deletes are safe to
      // retry after inspection; never broaden scope or refund spending ledgers.
      await parents.updateOne({ ...source, cleanupLeaseToken: token }, { $unset: { cleanupLeaseToken: '', cleanupLeaseUntil: '' } }, { maxTimeMS: 1000 }).catch(() => undefined);
      throw new Error('DEMO_CLEANUP_UNCONFIRMED');
    }
  }
  // Also supports retiring setup-only identity when no document was created.
  for (const name of ['knowledge_vectors', 'knowledge_chunk_sets']) {
    if (await db.collection(name).countDocuments({ tenantId }, { limit: 1, maxTimeMS: 1000 })) throw new Error('UNEXPECTED_DEMO_DERIVED_DATA');
  }
  const quotas = db.collection('document_quotas');
  const quota = await quotas.findOne({ _id: tenantId }, { maxTimeMS: 1000 });
  if (quota && (quota.count !== 0 || quota.bytes !== 0 || Object.keys(quota.reservations || {}).length)) throw new Error('DEMO_QUOTA_NOT_EMPTY');
  await quotas.deleteOne({ _id: tenantId, count: 0, bytes: 0, reservations: {} }, { maxTimeMS: 1000 });
  await db.collection<{ _id: string }>('document_upload_windows').deleteMany({ _id: { $regex: `^${tenantId.toHexString()}:` } }, { maxTimeMS: 1000 });
  await users.deleteOne(fixture, { maxTimeMS: 1000 });
  if (await users.countDocuments({ _id: tenantId }, { limit: 1, maxTimeMS: 1000 })) throw new Error('DEMO_IDENTITY_REMOVAL_UNCONFIRMED');
  if (documentId) {
    const saved = await parents.updateOne({ ...source, state: { $in: ['cancel_requested', 'cancelled'] }, quotaReleasedAt: { $exists: true } },
      { $set: { state: 'cancelled', updatedAt: new Date() } }, { maxTimeMS: 1000 });
    if (saved.matchedCount !== 1) throw new Error('DEMO_CLEANUP_UNCONFIRMED');
  }
  return { cleaned: true, ...(documentId ? { documentId } : {}), identityRemoved: true, spendingRecordsRetained: true };
}
