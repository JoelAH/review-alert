import { z } from 'zod';
import { ReviewVectorSearchSchema, authorizeReviewSearch, retrieveReviews } from './retrieve-reviews';
import { PROFILE_ID } from '../ingestion/identity';
import { AIError } from '../ai/errors';
import { RequestError } from '../security/auth';
import { reviewRetrievalSettings } from './settings';
import { embedSearchQuery, prepareSearchQuery } from './query-embedding';

export const SearchReviewsSchema = ReviewVectorSearchSchema.omit({ queryVector: true, profileId: true })
  .extend({ query: z.string().trim().min(1).max(1000) });

export async function searchReviews(actorUid: string, input: unknown, deadlineAt: number) {
  const parsed = SearchReviewsSchema.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid semantic search request', 400);
  reviewRetrievalSettings();
  const { query, ...scope } = parsed.data;
  const prepared = prepareSearchQuery(query);
  const requireTime = (ms: number) => {
    if (!Number.isFinite(deadlineAt) || Date.now() + ms > deadlineAt) throw new AIError('AI_TIME_BUDGET');
  };
  requireTime(5000);
  const tenantId = String(await authorizeReviewSearch(actorUid, scope.appIds));
  const result = await embedSearchQuery({ tenantId, actorUid, appIds: scope.appIds, deadlineAt }, prepared, 'reviews');
  requireTime(5000);
  const reviews = await retrieveReviews(actorUid, { ...scope, profileId: PROFILE_ID, queryVector: result.vector });
  return { reviews, mode: 'semantic', complete: false, embeddingCacheHit: result.embeddingCacheHit };
}
