import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { KnowledgeDocumentModel, DocumentWindowModel } from '../models/knowledge-document';
import { RequestError } from '../security/auth';
import { DocumentDraftSchema, inspectDocumentUpload } from './policy';
import { createDocumentDraft, ownedDocument, ownerFor, ownsApp } from './drafts';
import { DocumentStorage, documentStorage, objectKeys } from './storage';
import { hasPublishedEmbedding } from './processing-policy';
import { DOCUMENT_PROFILE_ID } from '../ingestion/identity';
import { revokeDocumentAssistantRuns } from '../assistant/revocation';

export const UploadStartSchema = DocumentDraftSchema.safeExtend({ sha256: z.string().regex(/^[a-f\d]{64}$/i).transform(s => s.toLowerCase()) });
const specFor = (doc: any) => ({ sizeBytes: doc.sizeBytes, contentType: doc.contentType, checksumSha256: doc.checksumSha256 });
export function assertStoredKeys(doc: any, storage: DocumentStorage) {
  const keys = objectKeys(String(doc.tenantId), String(doc.appId), doc._id);
  if (doc.storageBucket !== storage.config.bucket || doc.uploadKey !== keys.uploadKey || doc.verifiedKey !== keys.verifiedKey ||
      typeof doc.checksumSha256 !== 'string' || Buffer.from(doc.checksumSha256, 'base64').length !== 32) throw new RequestError('Document storage scope is invalid', 503);
  return keys;
}
export async function admitDocumentRequest(tenantId: string) {
  const id = `${tenantId}:${Math.floor(Date.now() / 60000)}`;
  try {
    await DocumentWindowModel.updateOne({ _id: id }, { $setOnInsert: { count: 0, expiresAt: new Date(Date.now() + 86400000) } }, { upsert: true, maxTimeMS: 1000 });
  } catch (error) { if ((error as any)?.code !== 11000) throw error; }
  const admitted = await DocumentWindowModel.findOneAndUpdate({ _id: id, count: { $lt: 10 } }, { $inc: { count: 1 } }, { new: true, maxTimeMS: 1000 });
  if (!admitted) throw new RequestError('Document request rate limit reached', 429);
}
export async function startDocumentUpload(actorUid: string, input: unknown, storage?: DocumentStorage) {
  const parsed = UploadStartSchema.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid document upload request', 400);
  const { sha256, ...metadata } = parsed.data;
  const owner = await ownerFor(actorUid);
  if (!ownsApp(owner, metadata.appId)) throw new RequestError('App access denied', 403);
  const store = storage || documentStorage();
  await admitDocumentRequest(String(owner._id));
  await store.verify();
  const draft = await createDocumentDraft(actorUid, metadata);
  const keys = objectKeys(String(owner._id), metadata.appId, draft.documentId);
  const checksumSha256 = Buffer.from(sha256, 'hex').toString('base64');
  const bound = await KnowledgeDocumentModel.findOneAndUpdate({ _id: draft.documentId, tenantId: owner._id,
    state: 'pending_upload', uploadKey: { $exists: false } }, { $set: { ...keys, storageBucket: store.config.bucket,
    checksumSha256, updatedAt: new Date() } }, { new: true, maxTimeMS: 1000 }).lean();
  if (!bound) throw new RequestError('Document state changed before upload grant', 409);
  const expiresIn = Math.min(300, Math.floor((Date.parse(draft.uploadExpiresAt) - Date.now()) / 1000));
  if (expiresIn < 1) throw new RequestError('Document upload grant expired', 410);
  const grant = await store.signUpload(keys.uploadKey, { ...metadata, checksumSha256 }, expiresIn);
  const current = await ownedDocument(actorUid, draft.documentId); // Recheck before exposing a bearer grant.
  if (current.state !== 'pending_upload' || current.checksumSha256 !== checksumSha256) throw new RequestError('Upload was cancelled before grant delivery', 409);
  return { ...draft, upload: { method: 'PUT', ...grant, sizeBytes: metadata.sizeBytes } };
}
export async function completeDocumentUpload(actorUid: string, documentId: string, storage?: DocumentStorage) {
  const doc = await ownedDocument(actorUid, documentId), store = storage || documentStorage();
  const keys = assertStoredKeys(doc, store);
  if (['uploaded_unverified', 'extracting', 'chunked', 'extraction_failed'].includes(doc.state)) return { documentId, state: doc.state, sha256: doc.sha256 };
  if (doc.state !== 'pending_upload' && !(doc.state === 'validating' && doc.leaseUntil && doc.leaseUntil.getTime() < Date.now())) {
    throw new RequestError('Document is not available for completion', 409);
  }
  if (doc.uploadExpiresAt.getTime() < Date.now()) throw new RequestError('Upload window expired', 410);
  await admitDocumentRequest(String(doc.tenantId)); await store.verify();
  const leaseToken = randomUUID();
  const claimed = await KnowledgeDocumentModel.findOneAndUpdate({ _id: documentId, tenantId: doc.tenantId,
    state: doc.state, ...(doc.state === 'validating' ? { leaseToken: doc.leaseToken } : {}) },
  { $set: { state: 'validating', leaseToken, leaseUntil: new Date(Date.now() + 60000), updatedAt: new Date() } }, { new: true, maxTimeMS: 1000 }).lean();
  if (!claimed) throw new RequestError('Document completion is already in progress', 409);
  try {
    const bytes = await store.read(keys.uploadKey, specFor(doc));
    const checked = inspectDocumentUpload({ appId: String(doc.appId), filename: doc.filename, contentType: doc.contentType, sizeBytes: doc.sizeBytes }, bytes);
    if (Buffer.from(checked.sha256, 'hex').toString('base64') !== doc.checksumSha256) throw new RequestError('Document checksum mismatch', 400);
    await store.seal(keys.verifiedKey, bytes, specFor(doc));
    await ownedDocument(actorUid, documentId);
    const saved = await KnowledgeDocumentModel.findOneAndUpdate({ _id: documentId, tenantId: doc.tenantId, state: 'validating', leaseToken },
      { $set: { state: 'uploaded_unverified', sha256: checked.sha256, verifiedAt: new Date(), updatedAt: new Date() },
        $unset: { leaseToken: '', leaseUntil: '' } }, { new: true, maxTimeMS: 1000 }).lean();
    if (!saved) throw new RequestError('Document was cancelled during completion', 409);
    return { documentId, state: 'uploaded_unverified', sha256: checked.sha256 };
  } catch (error) {
    // Keep the reservation. Cleanup removes partial/pending objects after grant
    // expiry; do not free room while a bearer URL can still create an object.
    await KnowledgeDocumentModel.updateOne({ _id: documentId, tenantId: doc.tenantId, state: 'validating', leaseToken },
      { $set: { state: 'failed', updatedAt: new Date() }, $unset: { leaseToken: '', leaseUntil: '' } }, { maxTimeMS: 1000 }).catch(() => undefined);
    throw error;
  }
}
export async function cancelDocumentUpload(actorUid: string, documentId: string) {
  const doc = await ownedDocument(actorUid, documentId, false);
  if (doc.state === 'cancelled' || doc.state === 'cancel_requested') {
    await revokeDocumentAssistantRuns(doc.tenantId, documentId);
    return { documentId, state: doc.state };
  }
  const changed = await KnowledgeDocumentModel.findOneAndUpdate({ _id: documentId, tenantId: doc.tenantId, state: doc.state },
    { $set: { state: 'cancel_requested', updatedAt: new Date() }, $unset: { leaseToken: '', leaseUntil: '', embeddingLeaseToken: '', embeddingLeaseUntil: '' } }, { new: true, maxTimeMS: 1000 }).lean();
  if (!changed) throw new RequestError('Document state changed; retry cancellation', 409);
  await revokeDocumentAssistantRuns(doc.tenantId, documentId);
  return { documentId, state: 'cancel_requested' };
}
export async function listDocuments(actorUid: string, appId: string) {
  if (!/^[a-f\d]{24}$/i.test(appId || '')) throw new RequestError('Invalid app ID', 400);
  const owner = await ownerFor(actorUid, false);
  if (!ownsApp(owner, appId.toLowerCase())) throw new RequestError('App access denied', 403);
  const docs = await KnowledgeDocumentModel.find({ tenantId: owner._id, appId: appId.toLowerCase(), state: { $ne: 'cancelled' } })
    .select({ _id: 1, appId: 1, filename: 1, contentType: 1, sizeBytes: 1, state: 1, createdAt: 1, embeddingStatus: 1,
      processingVersion: 1, embeddingCacheOnly: 1, activeEmbeddingProfileId: 1, embeddingProfileId: 1 }).sort({ createdAt: -1 }).limit(50).lean();
  return { documents: docs.map(d => ({ documentId: d._id, appId: String(d.appId), filename: d.filename,
    contentType: d.contentType, sizeBytes: d.sizeBytes, state: d.state, createdAt: d.createdAt.toISOString(),
    processingVersion: d.processingVersion || 0,
    hasPublishedEmbeddings: d.state === 'chunked' && hasPublishedEmbedding(d, DOCUMENT_PROFILE_ID),
    ...(d.embeddingCacheOnly !== undefined ? { embeddingCacheOnly: d.embeddingCacheOnly } : {}),
    ...(d.embeddingStatus ? { embeddingStatus: d.embeddingStatus } : {}) })) };
}
