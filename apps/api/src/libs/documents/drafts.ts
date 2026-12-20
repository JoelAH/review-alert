import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { UserModel } from '../models/user';
import { DocumentQuotaModel, KnowledgeDocumentModel } from '../models/knowledge-document';
import { RequestError } from '../security/auth';
import { DOCUMENT_LIMITS, DocumentDraftSchema } from './policy';

export async function ownerFor(actorUid: string, requireEnabled = true) {
  if (typeof actorUid !== 'string' || !actorUid.trim() || actorUid.length > 128) throw new RequestError('Unauthorized', 401);
  if (requireEnabled && (process.env.DOCUMENT_UPLOADS_ENABLED !== 'true' ||
      !(process.env.AI_OWNER_UIDS || '').split(',').map(s => s.trim()).includes(actorUid))) throw new RequestError('Document uploads are disabled', 503);
  const owner = await UserModel.findOne({ uid: actorUid }).select({ _id: 1, 'apps._id': 1 }).lean();
  if (!owner) throw new RequestError('App access denied', 403);
  return owner;
}
export function ownsApp(owner: any, appId: string) {
  return (owner.apps || []).some(app => String(app._id) === appId);
}
export async function releaseQuota(tenantId: Types.ObjectId, id: string, sizeBytes: number) {
  const path = `reservations.${id}`;
  await DocumentQuotaModel.updateOne({ _id: tenantId, [`${path}.bytes`]: sizeBytes }, {
    $inc: { count: -1, bytes: -sizeBytes }, $unset: { [path]: '' },
  }, { maxTimeMS: 1000 });
}

// Internal backend service: actorUid must come from verified authentication.
// This reserves metadata only, not an object key, URL, upload, or ingestion job.
export async function createDocumentDraft(actorUid: string, input: unknown) {
  const parsed = DocumentDraftSchema.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid document metadata', 400);
  const request = parsed.data;
  try {
    const owner = await ownerFor(actorUid);
    if (!ownsApp(owner, request.appId)) throw new RequestError('App access denied', 403);
    const tenantId = new Types.ObjectId(String(owner._id)), id = randomUUID(), now = new Date();
    try {
      await DocumentQuotaModel.updateOne({ _id: tenantId }, { $setOnInsert: { count: 0, bytes: 0, reservations: {} } }, { upsert: true, maxTimeMS: 1000 });
    } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
    const reserved = await DocumentQuotaModel.findOneAndUpdate({ _id: tenantId,
      count: { $lt: DOCUMENT_LIMITS.tenantDocuments }, bytes: { $lte: DOCUMENT_LIMITS.tenantBytes - request.sizeBytes },
      [`reservations.${id}`]: { $exists: false },
    }, { $inc: { count: 1, bytes: request.sizeBytes },
      $set: { [`reservations.${id}`]: { bytes: request.sizeBytes, createdAt: now } },
    }, { new: true, maxTimeMS: 1000 });
    if (!reserved) throw new RequestError('Document storage allowance reached', 429);
    const uploadExpiresAt = new Date(now.getTime() + 5 * 60000);
    try {
      await KnowledgeDocumentModel.create({ _id: id, tenantId, appId: new Types.ObjectId(request.appId),
        filename: request.filename, contentType: request.contentType, sizeBytes: request.sizeBytes,
        revision: 1, state: 'pending_upload', createdAt: now, updatedAt: now, uploadExpiresAt });
    } catch {
      // A failed/ambiguous create may already have committed. Keep the quota
      // reserved conservatively; never refund while a document might exist.
      throw new RequestError('Document draft could not be confirmed', 503);
    }
    return { documentId: id, appId: request.appId, state: 'pending_upload' as const, uploadExpiresAt: uploadExpiresAt.toISOString() };
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('Document drafts are unavailable', 503);
  }
}

export async function cancelDocumentDraft(actorUid: string, documentId: string) {
  if (typeof documentId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(documentId)) throw new RequestError('Invalid document ID', 400);
  try {
    const owner = await ownerFor(actorUid), tenantId = new Types.ObjectId(String(owner._id));
    const draft = await KnowledgeDocumentModel.findOne({ _id: documentId, tenantId }).lean();
    if (!draft || !ownsApp(owner, String(draft.appId))) throw new RequestError('Document access denied', 403);
    if (draft.uploadKey) throw new RequestError('Use the document-upload cancellation flow', 409);
    if (!['pending_upload', 'cancelled'].includes(draft.state)) throw new RequestError('Document cannot be cancelled', 409);
    if (draft.state === 'pending_upload') {
      const cancelled = await KnowledgeDocumentModel.findOneAndUpdate({ _id: documentId, tenantId, state: 'pending_upload', uploadKey: { $exists: false } },
        { $set: { state: 'cancelled', updatedAt: new Date() } }, { new: true, maxTimeMS: 1000 }).lean();
      if (!cancelled) throw new RequestError('Document state changed; retry cancellation', 409);
    }
    // Retried cancellation can finish a failed quota release; the conditional
    // reservation removal makes the decrement idempotent.
    await releaseQuota(tenantId, documentId, draft.sizeBytes);
    return { documentId, state: 'cancelled' as const };
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('Document cancellation is unavailable', 503);
  }
}

export async function ownedDocument(actorUid: string, documentId: string, requireEnabled = true) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(documentId || '')) throw new RequestError('Invalid document ID', 400);
  const owner = await ownerFor(actorUid, requireEnabled);
  const doc = await KnowledgeDocumentModel.findOne({ _id: documentId, tenantId: owner._id }).lean();
  if (!doc || !ownsApp(owner, String(doc.appId))) throw new RequestError('Document access denied', 403);
  return doc;
}
