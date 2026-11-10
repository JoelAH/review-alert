import { EMBEDDING_PROFILE } from '../ingestion/identity';

export const EVIDENCE_COLLECTION = 'ai_evidence';
export const REVIEW_VECTOR_INDEX = 'review_evidence_vector_v1';
export const VECTOR_FILTER_FIELDS = ['tenantId', 'appId', 'sourceType', 'profileId', 'status',
  'rating', 'category', 'reviewDate', 'appVersion'] as const;

// Definition only: importing this module never creates or changes an index.
export function reviewVectorIndexDefinition() {
  return { fields: [
    { type: 'vector', path: 'vector', numDimensions: EMBEDDING_PROFILE.dimensions, similarity: 'cosine' },
    ...VECTOR_FILTER_FIELDS.map(path => ({ type: 'filter', path })),
  ] };
}

export function matchesReviewVectorIndex(definition: unknown): boolean {
  const fields = (definition as { fields?: unknown[] } | undefined)?.fields;
  if (!Array.isArray(fields)) return false;
  const vectors = fields.filter((field: any) => field?.type === 'vector') as Record<string, unknown>[];
  return vectors.length === 1 && vectors[0].path === 'vector' &&
    vectors[0].numDimensions === EMBEDDING_PROFILE.dimensions && vectors[0].similarity === 'cosine' &&
    VECTOR_FILTER_FIELDS.every(path => fields.some((field: any) => field?.type === 'filter' && field.path === path));
}
