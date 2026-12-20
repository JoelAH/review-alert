import { z } from 'zod';
import { DocumentVectorSearchSchema, authorizeDocumentSearch, retrieveDocuments, documentRetrievalSettings } from './retrieve-documents';
import { assertDocumentIndexReady } from './document-vector-index';
import { embedSearchQuery, prepareSearchQuery } from './query-embedding';
import { DOCUMENT_PROFILE_ID } from '../ingestion/identity';
import { RequestError } from '../security/auth';
import { AIError } from '../ai/errors';
import { KnowledgeDocumentModel } from '../models/knowledge-document';
import { publishedEmbeddingFilter } from '../documents/processing-policy';
import { invokeEmbeddings } from '../ai/embeddings';

export const SearchDocumentsSchema = DocumentVectorSearchSchema.omit({ queryVector: true, profileId: true })
  .extend({ query: z.string().trim().min(1).max(1000) });
// Optional provider injection is internal TypeScript wiring, never JSON input.
export async function searchDocuments(actorUid: string, input: unknown, deadlineAt: number, embed?: typeof invokeEmbeddings) {
  const parsed = SearchDocumentsSchema.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid document search request', 400);
  documentRetrievalSettings(); // Invalid policy must fail before spending.
  const { query, ...scope } = parsed.data, prepared = prepareSearchQuery(query);
  const requireTime = (ms: number) => {
    if (!Number.isFinite(deadlineAt) || Date.now() + ms > deadlineAt) throw new AIError('AI_TIME_BUDGET');
  };
  requireTime(7000);
  const tenantId = String(await authorizeDocumentSearch(actorUid, scope.appIds, scope.documentIds));
  const available = await KnowledgeDocumentModel.exists({ tenantId, appId: { $in: scope.appIds }, state: 'chunked',
    ...publishedEmbeddingFilter(DOCUMENT_PROFILE_ID),
    ...(scope.documentIds ? { _id: { $in: scope.documentIds } } : {}),
  }).maxTimeMS(500);
  if (!available) return { chunks: [], mode: 'semantic', complete: false, embeddingCacheHit: false };
  await assertDocumentIndexReady();
  const context = { tenantId, actorUid, appIds: scope.appIds, deadlineAt };
  const result = await (embed ? embedSearchQuery(context, prepared, 'documents', embed)
    : embedSearchQuery(context, prepared, 'documents'));
  requireTime(5000);
  const chunks = await retrieveDocuments(actorUid, { ...scope, profileId: DOCUMENT_PROFILE_ID, queryVector: result.vector });
  return { chunks, mode: 'semantic', complete: false, embeddingCacheHit: result.embeddingCacheHit };
}
