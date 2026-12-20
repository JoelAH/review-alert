import { DOCUMENT_EMBEDDING_PROFILE } from '../ingestion/identity';
import { DocumentVectorModel } from '../models/knowledge-document';
import { RequestError } from '../security/auth';

export const DOCUMENT_VECTOR_COLLECTION = 'knowledge_vectors';
export const DOCUMENT_VECTOR_INDEX = 'document_chunks_vector_v1';
export type DocumentSearchIndex = { name: string; type?: unknown; status?: unknown; queryable?: unknown; latestDefinition?: unknown };
const filters = ['tenantId', 'appId', 'profileId', 'documentId'] as const;
// Definition only; no index mutation on import or startup.
export function documentVectorIndexDefinition() {
  return { fields: [
    { type: 'vector', path: 'vector', numDimensions: DOCUMENT_EMBEDDING_PROFILE.dimensions, similarity: 'cosine' },
    ...filters.map(path => ({ type: 'filter', path })),
  ] };
}
export function matchesDocumentVectorIndex(definition: unknown) {
  const fields = (definition as any)?.fields;
  if (!Array.isArray(fields)) return false;
  const vectors = fields.filter(field => field?.type === 'vector');
  return vectors.length === 1 && vectors[0].path === 'vector' && vectors[0].numDimensions === DOCUMENT_EMBEDDING_PROFILE.dimensions &&
    vectors[0].similarity === 'cosine' && filters.every(path => fields.some(field => field?.type === 'filter' && field.path === path));
}
// Preflight before a paid query embedding: a configured flag alone does not
// establish that the index exists, has correct filters, or is queryable.
export async function assertDocumentIndexReady() {
  try {
    const indexes = await DocumentVectorModel.collection.listSearchIndexes({ maxTimeMS: 1000 }).toArray();
    const index: DocumentSearchIndex | undefined = indexes.find(index => index.name === DOCUMENT_VECTOR_INDEX);
    if (!index || index.type !== 'vectorSearch' || index.status !== 'READY' || index.queryable !== true ||
        !matchesDocumentVectorIndex(index.latestDefinition)) throw new Error('INDEX_NOT_READY');
  } catch { throw new RequestError('Document search is unavailable', 503); }
}
