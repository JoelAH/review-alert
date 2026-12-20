import { createHash } from 'node:crypto';
import { AIEvidenceModel } from '../models/review-pipeline';
import { KnowledgeDocumentModel } from '../models/knowledge-document';
import { authorizeReviewSearch, retrieveReviews } from '../search/retrieve-reviews';
import { authorizeDocumentSearch, retrieveDocuments } from '../search/retrieve-documents';
import { assertDocumentIndexReady } from '../search/document-vector-index';
import { matchesReviewVectorIndex, REVIEW_VECTOR_INDEX } from '../search/vector-index';
import { embedSearchQuery, prepareSearchQuery } from '../search/query-embedding';
import { DOCUMENT_PROFILE_ID, PROFILE_ID } from '../ingestion/identity';
import { publishedEmbeddingFilter } from '../documents/processing-policy';
import { redactReview } from '../ai/classification-schema';
import { AssistantRequest, Evidence } from './contract';
import { authorizeAssistant } from './access';

export async function gatherAssistantEvidence(actorUid: string, request: AssistantRequest, deadlineAt: number) {
  const tenantId = await authorizeAssistant(actorUid, request.appIds);
  await authorizeReviewSearch(actorUid, request.appIds);
  const reviewsAvailable = !!await AIEvidenceModel.exists({ tenantId, appId: { $in: request.appIds }, sourceType: 'review', profileId: PROFILE_ID, status: 'ready' }).maxTimeMS(1000);
  let documentsAvailable = false;
  if (request.includeDocuments) {
    await authorizeDocumentSearch(actorUid, request.appIds);
    documentsAvailable = !!await KnowledgeDocumentModel.exists({ tenantId, appId: { $in: request.appIds }, state: 'chunked', ...publishedEmbeddingFilter(DOCUMENT_PROFILE_ID) }).maxTimeMS(1000);
  }
  if (!reviewsAvailable && !documentsAvailable) return { evidence: [] as Evidence[], revalidate: async () => true };
  if (reviewsAvailable) {
    const indexes = await AIEvidenceModel.collection.listSearchIndexes().toArray();
    if (!indexes.some((index: any) => index.name === REVIEW_VECTOR_INDEX && index.queryable === true && index.status === 'READY' && matchesReviewVectorIndex(index.latestDefinition))) throw new Error('REVIEW_INDEX_NOT_READY');
  }
  if (documentsAvailable) await assertDocumentIndexReady();
  const prepared = prepareSearchQuery(request.question);
  // Query spaces share the existing model/dimensions/normalization. One model
  // request, then two independently authorized and filtered retrievers.
  const { vector } = await embedSearchQuery({ tenantId: String(tenantId), actorUid, appIds: request.appIds, deadlineAt }, prepared, 'reviews');
  const read = async () => {
    const reviews = reviewsAvailable ? await retrieveReviews(actorUid, { appIds: request.appIds, filters: request.filters, profileId: PROFILE_ID, queryVector: vector }) : [];
    const documents = documentsAvailable ? await retrieveDocuments(actorUid, { appIds: request.appIds, profileId: DOCUMENT_PROFILE_ID, queryVector: vector }) : [];
    const candidates = [
      ...reviews.slice(0, 6).map(row => ({ kind: 'review' as const, text: row.text, reference: { appId: row.appId, reviewId: row.reviewId } })),
      ...documents.slice(0, 4).map(row => ({ kind: 'document' as const, text: row.text, reference: { appId: row.appId, filename: row.filename, ...row.source } })),
    ];
    const seen = new Set<string>(); let bytes = 0;
    return candidates.flatMap(row => {
      const text = redactReview(row.text).slice(0, 2000), key = createHash('sha256').update(text).digest('hex');
      if (seen.has(key) || bytes + Buffer.byteLength(text) > 12000) return [];
      seen.add(key); bytes += Buffer.byteLength(text); return [{ ...row, reference: { ...row.reference, contentHash: key }, text, id: `E${seen.size}` }];
    });
  };
  const evidence = await read();
  return { evidence, revalidate: async () => {
    await authorizeAssistant(actorUid, request.appIds);
    const current = await read();
    return evidence.every(item => current.some(row => row.kind === item.kind && row.text === item.text && JSON.stringify(row.reference) === JSON.stringify(item.reference)));
  } };
}
