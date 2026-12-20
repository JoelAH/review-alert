import { randomUUID } from 'node:crypto';
import { KnowledgeDocumentModel, DocumentQuotaModel, DocumentWindowModel, DocumentChunkSetModel, DocumentVectorModel } from '../models/knowledge-document';
import { releaseQuota } from './drafts';
import { documentStorage, DocumentStorage } from './storage';
import { assertStoredKeys } from './uploads';
import { pruneUnpublishedChunkSets } from './ingestion';
import { pruneDocumentVectors } from './embeddings';

// Existing EventBridge/Lambda schedule calls this with a short separate budget.
// No cleanup side effects at all unless explicitly enabled. No inference.
export async function cleanupDocumentUploads(deadlineAt: number, storage?: DocumentStorage) {
  if (process.env.DOCUMENT_CLEANUP_ENABLED !== 'true') return { cleaned: 0, orphansReleased: 0 };
  const now = new Date(), expired = new Date(now.getTime() - 3600000);
  let cleaned = 0, orphansReleased = 0;
  const candidates = await KnowledgeDocumentModel.find({ uploadExpiresAt: { $lte: expired }, quotaReleasedAt: { $exists: false },
    state: { $in: ['pending_upload', 'validating', 'failed', 'cancel_requested', 'cancelled'] },
    $or: [{ cleanupLeaseUntil: { $exists: false } }, { cleanupLeaseUntil: { $lt: now } }],
  }).sort({ uploadExpiresAt: 1 }).limit(20).lean();
  let store = storage;
  for (const doc of candidates) {
    if (Date.now() + 1500 >= deadlineAt) break;
    const cleanupLeaseToken = randomUUID();
    const claimed = await KnowledgeDocumentModel.findOneAndUpdate({ _id: doc._id, tenantId: doc.tenantId, state: doc.state,
      $or: [{ cleanupLeaseUntil: { $exists: false } }, { cleanupLeaseUntil: { $lt: now } }] },
    { $set: { cleanupLeaseToken, cleanupLeaseUntil: new Date(Date.now() + 60000) } }, { new: true, maxTimeMS: 1000 }).lean();
    if (!claimed) continue;
    try {
      if (doc.uploadKey) {
        store ||= documentStorage(); await store.verify();
        const keys = assertStoredKeys(doc, store);
        await store.remove(keys.uploadKey); await store.remove(keys.verifiedKey);
      }
      await DocumentVectorModel.deleteMany({ documentId: doc._id, tenantId: doc.tenantId }, { maxTimeMS: 1000 });
      await DocumentChunkSetModel.deleteMany({ documentId: doc._id, tenantId: doc.tenantId }, { maxTimeMS: 1000 });
      await releaseQuota(doc.tenantId, doc._id, doc.sizeBytes);
      await KnowledgeDocumentModel.updateOne({ _id: doc._id, tenantId: doc.tenantId, cleanupLeaseToken },
        { $set: { state: 'cancelled', quotaReleasedAt: new Date(), updatedAt: new Date() },
          $unset: { cleanupLeaseToken: '', cleanupLeaseUntil: '', leaseToken: '', leaseUntil: '', embeddingLeaseToken: '', embeddingLeaseUntil: '' } }, { maxTimeMS: 1000 });
      cleaned++;
    } catch {
      console.warn('document_cleanup_retry'); // Never SDK errors, keys, URLs, or filenames.
      await KnowledgeDocumentModel.updateOne({ _id: doc._id, cleanupLeaseToken }, { $unset: { cleanupLeaseToken: '', cleanupLeaseUntil: '' } }, { maxTimeMS: 1000 }).catch(() => undefined);
    }
  }
  // Reconcile 7A's ambiguous-create reservations only after 24h and a confirmed
  // absent document. No upload URL is issued before a persisted document exists.
  const tenants = await DocumentQuotaModel.find({}).sort({ reconciledAt: 1 }).limit(20).lean();
  for (const tenant of tenants) {
    if (Date.now() + 1500 >= deadlineAt) break;
    for (const [id, entry] of Object.entries(tenant.reservations || {}) as [string, any][]) {
      if (Date.now() + 1500 >= deadlineAt) break;
      const createdAt = entry?.createdAt ? new Date(entry.createdAt).getTime() : NaN;
      if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id) ||
          !Number.isFinite(createdAt) || createdAt > now.getTime() - 86400000 ||
          !Number.isSafeInteger(entry.bytes) || entry.bytes < 1) continue;
      if (!await KnowledgeDocumentModel.exists({ _id: id, tenantId: tenant._id })) {
        await releaseQuota(tenant._id, id, entry.bytes); orphansReleased++;
      }
    }
    await DocumentQuotaModel.updateOne({ _id: tenant._id }, { $set: { reconciledAt: now } }, { maxTimeMS: 1000 });
  }
  await DocumentWindowModel.deleteMany({ expiresAt: { $lt: now } }, { maxTimeMS: 1000 });
  if (Date.now() + 1500 < deadlineAt) await pruneUnpublishedChunkSets(deadlineAt);
  if (Date.now() + 1500 < deadlineAt) await pruneDocumentVectors(deadlineAt);
  await KnowledgeDocumentModel.deleteMany({ state: 'cancelled', quotaReleasedAt: { $lt: new Date(now.getTime() - 30 * 86400000) } }, { maxTimeMS: 1000 });
  return { cleaned, orphansReleased, batchFull: candidates.length === 20 };
}
