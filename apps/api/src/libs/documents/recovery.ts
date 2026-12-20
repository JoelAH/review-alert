import { createHash } from 'node:crypto';
import { z } from 'zod';
import { KnowledgeDocumentModel } from '../models/knowledge-document';
import { ownedDocument } from './drafts';
import { admitDocumentRequest } from './uploads';
import { processingVersionFilter } from './processing-policy';
import { EXTRACTION_PROFILE } from './extraction-contract';
import { RequestError } from '../security/auth';

export const DocumentProcessingSchema = z.strictObject({
  requestId: z.string().uuid().transform(id => id.toLowerCase()),
  expectedVersion: z.number().int().min(0).max(99),
  operation: z.enum(['retry-extraction', 'resume-embeddings', 'reindex']),
  allowPaidEmbeddingCalls: z.boolean().default(false),
});
function assertRecoveryEnabled(actorUid: string) {
  if (process.env.DOCUMENT_RECOVERY_ENABLED !== 'true' ||
      !(process.env.AI_OWNER_UIDS || '').split(',').map(uid => uid.trim()).includes(actorUid)) throw new RequestError('Document recovery is disabled', 503);
}
const response = (documentId: string, event: any) => ({ documentId, requestId: event.requestId,
  processingVersion: event.version, state: event.state, embeddingStatus: event.embeddingStatus,
  embeddingCacheOnly: !event.allowPaidEmbeddingCalls });

// Queue intent and its approval/audit event commit in the same parent update.
// Never invokes S3, parsing or a model. No client-supplied tenant/model/profile.
export async function requestDocumentProcessing(actorUid: string, documentId: string, input: unknown) {
  const parsed = DocumentProcessingSchema.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid document processing request', 400);
  assertRecoveryEnabled(actorUid);
  const request = parsed.data, doc = await ownedDocument(actorUid, documentId, false);
  if (['cancel_requested', 'cancelled'].includes(doc.state)) throw new RequestError('Cancelled documents cannot be restarted', 409);
  const prior = doc.controlHistory?.find(event => event.requestId === request.requestId);
  if (prior) {
    if (prior.operation !== request.operation || prior.expectedVersion !== request.expectedVersion ||
        prior.allowPaidEmbeddingCalls !== request.allowPaidEmbeddingCalls) throw new RequestError('Request ID already used for another operation', 409);
    return response(documentId, prior);
  }
  if ((doc.processingVersion || 0) !== request.expectedVersion) throw new RequestError('Document changed; refresh its status', 409);
  if ((doc.controlHistory?.length || 0) >= 100) throw new RequestError('Document processing request limit reached', 429);
  const now = new Date();
  if (doc.lastProcessingRequestAt && doc.lastProcessingRequestAt.getTime() > now.getTime() - 60000) throw new RequestError('Wait before requesting document processing again', 429);
  if ((doc.state === 'extracting' && doc.leaseUntil && doc.leaseUntil > now) ||
      (['leased', 'calling'].includes(doc.embeddingStatus || '') && doc.embeddingLeaseUntil && doc.embeddingLeaseUntil > now)) {
    throw new RequestError('Document processing is still running', 409);
  }
  let state = doc.state;
  if (request.operation === 'retry-extraction') {
    if (!['extraction_failed', 'extracting'].includes(doc.state) || !doc.verifiedKey || !doc.sha256 ||
        ['DOCUMENT_ENCRYPTED', 'DOCUMENT_INVALID', 'DOCUMENT_NO_TEXT', 'DOCUMENT_LIMIT'].includes(doc.extractionError || '')) {
      throw new RequestError('Document needs a replacement file or cannot retry extraction', 409);
    }
    state = 'uploaded_unverified';
  } else if (doc.state !== 'chunked' || !doc.chunkSetId || doc.extractionProfile !== EXTRACTION_PROFILE ||
      (request.operation === 'resume-embeddings' && doc.embeddingStatus === 'embedded')) {
    throw new RequestError('Document is not available for this processing operation', 409);
  }
  await admitDocumentRequest(String(doc.tenantId));
  await ownedDocument(actorUid, documentId, false); // Current app ownership before mutation.
  assertRecoveryEnabled(actorUid);
  const event = { ...request, version: request.expectedVersion + 1, actorHash: createHash('sha256').update(actorUid).digest('hex'),
    at: now, previousState: doc.state, previousEmbeddingStatus: doc.embeddingStatus,
    previousReservationId: doc.embeddingReservationId, state, embeddingStatus: 'pending' };
  const set: Record<string, unknown> = { state, embeddingStatus: 'pending', embeddingCacheOnly: !request.allowPaidEmbeddingCalls,
    processingVersion: event.version, lastProcessingRequestAt: now, updatedAt: now };
  if (request.operation === 'retry-extraction') set.extractionAttempts = 0;
  // Preserve already published same-source vectors while rebuilding. Never
  // manufacture publication from an incomplete/uncertain initial generation.
  if (doc.activeEmbeddingProfileId) set.activeEmbeddingProfileId = doc.activeEmbeddingProfileId;
  else if (doc.embeddingStatus === 'embedded' && doc.embeddingProfileId) set.activeEmbeddingProfileId = doc.embeddingProfileId;
  const changed = await KnowledgeDocumentModel.findOneAndUpdate({ _id: documentId, tenantId: doc.tenantId, appId: doc.appId,
    state: doc.state, ...processingVersionFilter(doc),
    embeddingStatus: doc.embeddingStatus == null ? { $exists: false } : doc.embeddingStatus,
    leaseToken: doc.leaseToken == null ? { $exists: false } : doc.leaseToken,
    embeddingLeaseToken: doc.embeddingLeaseToken == null ? { $exists: false } : doc.embeddingLeaseToken,
    'controlHistory.requestId': { $ne: request.requestId },
    $or: [{ lastProcessingRequestAt: { $exists: false } }, { lastProcessingRequestAt: { $lte: new Date(now.getTime() - 60000) } }],
  }, { $set: set, $push: { controlHistory: event }, $unset: { leaseToken: '', leaseUntil: '', embeddingLeaseToken: '', embeddingLeaseUntil: '',
    embeddingAvailableAt: '', embeddingError: '', extractionError: '' } }, { new: true, runValidators: true, maxTimeMS: 1000 }).lean();
  if (!changed) throw new RequestError('Document changed; refresh its status', 409);
  return response(documentId, event);
}
