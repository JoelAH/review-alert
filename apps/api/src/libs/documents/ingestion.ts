import { randomUUID } from 'node:crypto';
import { KnowledgeDocumentModel, DocumentChunkSetModel } from '../models/knowledge-document';
import { UserModel } from '../models/user';
import { ownsApp } from './drafts';
import { assertStoredKeys } from './uploads';
import { documentStorage, DocumentStorage } from './storage';
import { extractDocument } from './extraction';
import { ExtractionError, EXTRACTION_PROFILE } from './extraction-contract';
import { processingVersionFilter } from './processing-policy';

const allowedOwners = () => (process.env.AI_OWNER_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
async function authorized(doc: any) {
  const owner = await UserModel.findOne({ _id: doc.tenantId, uid: { $in: allowedOwners() } }).select({ 'apps._id': 1 }).lean();
  return !!owner && ownsApp(owner, String(doc.appId));
}
// At most two files per existing scheduled invocation. No LLM calls or new queue.
// Invalid files fail visibly. Transient I/O failures and abandoned leases can
// retry on the next schedule (three claims maximum); explicit reindex is 07D.
export async function processDocumentExtractions(deadlineAt: number, storage?: DocumentStorage,
  extract = extractDocument, scope?: { tenantId: string; appId: string; documentId: string }) {
  if (process.env.DOCUMENT_EXTRACTION_ENABLED !== 'true' || !allowedOwners().length) return { chunked: 0, failed: 0 };
  const owners = await UserModel.find({ uid: { $in: allowedOwners() } }).select({ _id: 1, 'apps._id': 1 }).lean();
  const scopes = owners.filter(owner => owner.apps?.length).map(owner => ({ tenantId: owner._id, appId: { $in: owner.apps.map(app => app._id) } }));
  if (!scopes.length) return { chunked: 0, failed: 0 };
  const now = new Date();
  const candidates = await KnowledgeDocumentModel.find({
    ...(scope ? { _id: scope.documentId, tenantId: scope.tenantId, appId: scope.appId } : {}),
    $and: [{ $or: scopes }, { $or: [{ state: 'uploaded_unverified' }, { state: 'extracting' as const, leaseUntil: { $lt: now } }] }],
  }).sort({ verifiedAt: 1 }).limit(2).lean();
  let chunked = 0, failed = 0, store = storage;
  for (const doc of candidates) {
    // Verify + read + parse + DB finalization fit comfortably inside this budget.
    if (Date.now() + 45000 >= deadlineAt) break;
    if (!await authorized(doc)) continue;
    if ((doc.extractionAttempts || 0) >= 3) {
      await KnowledgeDocumentModel.updateOne({ _id: doc._id, tenantId: doc.tenantId, state: doc.state, leaseToken: doc.leaseToken, ...processingVersionFilter(doc) },
        { $set: { state: 'extraction_failed', extractionError: 'DOCUMENT_TIMEOUT', updatedAt: new Date() },
          $unset: { leaseToken: '', leaseUntil: '' } }, { maxTimeMS: 1000 });
      failed++; continue;
    }
    const leaseToken = randomUUID(), leaseUntil = new Date(Date.now() + 60000);
    const claimed = await KnowledgeDocumentModel.findOneAndUpdate({ _id: doc._id, tenantId: doc.tenantId, state: doc.state,
      ...processingVersionFilter(doc),
      $or: [{ extractionAttempts: { $exists: false } }, { extractionAttempts: { $lt: 3 } }],
      ...(doc.state === 'extracting' ? { leaseToken: doc.leaseToken, leaseUntil: { $lt: now } } : {}),
    }, { $set: { state: 'extracting' as const, leaseToken, leaseUntil, updatedAt: new Date() }, $inc: { extractionAttempts: 1 } },
    { new: true, maxTimeMS: 1000 }).lean();
    if (!claimed) continue;
    const fence = () => ({ _id: doc._id, tenantId: doc.tenantId, state: 'extracting' as const, leaseToken, leaseUntil: { $gt: new Date() }, ...processingVersionFilter(doc) });
    try {
      store ||= documentStorage();
      const keys = assertStoredKeys(doc, store);
      if (!/^[a-f\d]{64}$/.test(doc.sha256 || '') || Buffer.from(doc.sha256!, 'hex').toString('base64') !== doc.checksumSha256) {
        throw new ExtractionError('DOCUMENT_INVALID');
      }
      await store.verify();
      const bytes = await store.read(keys.verifiedKey, { sizeBytes: doc.sizeBytes, contentType: doc.contentType, checksumSha256: doc.checksumSha256! });
      const format = doc.contentType === 'application/pdf' ? 'pdf' : doc.filename.toLowerCase().endsWith('.md') ? 'markdown' : 'text';
      const result = await extract(bytes, format);
      if (result.profile !== EXTRACTION_PROFILE || !await authorized(doc) || !await KnowledgeDocumentModel.exists(fence())) continue;
      // New immutable set for each lease: a stale worker cannot overwrite the
      // result another worker is publishing. One Mongo write avoids partial sets.
      const chunkSetId = leaseToken;
      await DocumentChunkSetModel.create({ _id: chunkSetId, tenantId: doc.tenantId, appId: doc.appId,
        documentId: doc._id, revision: doc.revision, sourceSha256: doc.sha256, ...result, createdAt: new Date() });
      const saved = await KnowledgeDocumentModel.updateOne(fence(), {
        $set: { state: 'chunked' as const, chunkSetId, extractionProfile: result.profile, chunkCount: result.chunks.length, extractedAt: new Date(), updatedAt: new Date() },
        $unset: { leaseToken: '', leaseUntil: '', extractionError: '' },
      }, { maxTimeMS: 1000 });
      if (saved.modifiedCount) chunked++;
    } catch (error) {
      const deterministic = error instanceof ExtractionError;
      const code = deterministic ? error.code : 'DOCUMENT_UNAVAILABLE';
      const saved = await KnowledgeDocumentModel.updateOne(fence(), { $set: { state: deterministic ? 'extraction_failed' : 'uploaded_unverified', extractionError: code, updatedAt: new Date() },
        $unset: { leaseToken: '', leaseUntil: '' } }, { maxTimeMS: 1000 });
      if (saved.modifiedCount) failed++;
      console.warn('document_extraction_failed', code); // No text, filenames, URLs or SDK exceptions.
    }
  }
  return { chunked, failed };
}

export async function pruneUnpublishedChunkSets(deadlineAt: number) {
  const sets = await DocumentChunkSetModel.find({ createdAt: { $lt: new Date(Date.now() - 86400000) } })
    .sort({ pruneCheckedAt: 1, createdAt: 1 }).limit(20).lean();
  for (const set of sets) {
    if (Date.now() + 1500 >= deadlineAt) break;
    const active = await KnowledgeDocumentModel.exists({ _id: set.documentId, tenantId: set.tenantId,
      chunkSetId: set._id, state: 'chunked' as const });
    if (!active) await DocumentChunkSetModel.deleteOne({ _id: set._id, tenantId: set.tenantId }, { maxTimeMS: 1000 });
    else await DocumentChunkSetModel.updateOne({ _id: set._id, tenantId: set.tenantId }, { $set: { pruneCheckedAt: new Date() } }, { maxTimeMS: 1000 });
  }
}
