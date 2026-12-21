import { isDelegated } from './delegation';
import { Types } from 'mongoose';
import { z } from 'zod';
import { UserModel } from '../models/user';
import { ReviewModel } from '../models/review';
import { AIEvidenceModel } from '../models/review-pipeline';
import { RequestError } from '../security/auth';
import { ClassificationSchema } from '../ai/classification-schema';
import { EMBEDDING_PROFILE, PROFILE_ID, embeddingInput, reviewHash } from '../ingestion/identity';
import { REVIEW_VECTOR_INDEX } from './vector-index';
import { REVIEW_RETRIEVAL_SETTINGS, reviewRetrievalSettings } from './settings';

const objectId = z.string().regex(/^[a-f\d]{24}$/i).transform(id => id.toLowerCase());
const filtersSchema = z.strictObject({
  rating: z.number().int().min(1).max(5).optional(),
  category: ClassificationSchema.shape.category.optional(),
  dateFrom: z.string().datetime({ offset: true }).optional(),
  dateTo: z.string().datetime({ offset: true }).optional(),
  appVersion: z.string().trim().min(1).max(100).optional(),
}).refine(f => !f.dateFrom || !f.dateTo || Date.parse(f.dateFrom) <= Date.parse(f.dateTo));
export const ReviewVectorSearchSchema = z.strictObject({
  appIds: z.array(objectId).min(1).max(50).refine(ids => new Set(ids).size === ids.length),
  profileId: z.literal(PROFILE_ID),
  queryVector: z.array(z.number().finite().min(-1).max(1)).length(EMBEDDING_PROFILE.dimensions)
    .refine(vector => vector.reduce((sum, value) => sum + value * value, 0) > 1e-12),
  filters: filtersSchema.optional(),
});
export type ReviewVectorSearch = z.infer<typeof ReviewVectorSearchSchema>;
export type RetrievedReview = {
  reviewId: string; appId: string; text: string; score: number; rating: number; date: string;
  category?: string; appVersion?: string;
  source: { store?: string; reviewId?: string; url?: string };
};
const { finalLimit: FINAL_LIMIT, evidenceLimit: EVIDENCE_LIMIT, numCandidates: CANDIDATES } = REVIEW_RETRIEVAL_SETTINGS;

function authorizedApps(owner: any, ids: string[]) {
  const owned = new Set((owner?.apps || []).map(app => String(app._id)));
  return !!owner && ids.every(id => owned.has(id));
}
// Shared preflight: callers generating query embeddings must authorize BEFORE
// spending tokens. Retrieval repeats it so cached vectors never bypass access.
export async function authorizeReviewSearch(actorUid: string, appIds: string[]) {
  if (typeof actorUid !== 'string' || !actorUid.trim() || actorUid.length > 128) {
    throw new RequestError('Invalid semantic search request', 400);
  }
  if (process.env.AI_SEMANTIC_SEARCH_ENABLED !== 'true' ||
      !isDelegated(actorUid) && !(process.env.AI_OWNER_UIDS || '').split(',').map(uid => uid.trim()).includes(actorUid)) {
    throw new RequestError('Semantic search is disabled', 503);
  }
  const owner = await UserModel.findOne({ uid: actorUid }).select({ _id: 1, 'apps._id': 1 }).lean();
  if (!authorizedApps(owner, appIds)) throw new RequestError('App access denied', 403);
  return new Types.ObjectId(String(owner._id));
}
function currentFilters(review: any, filters: ReviewVectorSearch['filters']) {
  const time = new Date(review.date).getTime();
  return Number.isFinite(time) && (!filters || (
    (filters.rating === undefined || review.rating === filters.rating) &&
    (filters.category === undefined || review.quest === filters.category) &&
    (filters.appVersion === undefined || review.appVersion === filters.appVersion) &&
    (!filters.dateFrom || time >= Date.parse(filters.dateFrom)) &&
    (!filters.dateTo || time <= Date.parse(filters.dateTo))));
}
function sourceReference(review: any): RetrievedReview['source'] {
  const hosts: Record<string, string[]> = { GooglePlay: ['play.google.com'], AppleStore: ['apps.apple.com', 'itunes.apple.com'],
    ChromeExt: ['chromewebstore.google.com', 'chrome.google.com'] };
  const store = typeof review.sourceStore === 'string' && hosts[review.sourceStore] ? review.sourceStore : undefined;
  let url: string | undefined;
  try {
    const candidate = new URL(review.sourceUrl);
    if (store && candidate.protocol === 'https:' && !candidate.username && !candidate.password &&
        hosts[store].includes(candidate.hostname)) url = candidate.toString();
  } catch { /* A review ID remains citeable even without a trusted store URL. */ }
  return { ...(store ? { store } : {}), ...(typeof review.sourceReviewId === 'string' ? { reviewId: review.sourceReviewId } : {}),
    ...(url ? { url } : {}) };
}

// actorUid MUST come from verified backend authentication, never request/model
// arguments. This service deliberately accepts no caller-provided tenant ID.
export async function retrieveReviews(actorUid: string, input: ReviewVectorSearch): Promise<RetrievedReview[]> {
  const parsed = ReviewVectorSearchSchema.safeParse(input);
  if (!parsed.success || typeof actorUid !== 'string' || !actorUid.trim() || actorUid.length > 128) {
    throw new RequestError('Invalid semantic search request', 400);
  }
  const request = parsed.data;
  try {
    const { minScore } = reviewRetrievalSettings();
    const tenantId = await authorizeReviewSearch(actorUid, request.appIds);
    const apps = request.appIds.map(id => new Types.ObjectId(id));
    const filter: Record<string, unknown> = { tenantId, appId: { $in: apps }, sourceType: 'review',
      profileId: PROFILE_ID, status: 'ready' };
    const f = request.filters;
    if (f?.rating !== undefined) filter.rating = f.rating;
    if (f?.category) filter.category = f.category;
    if (f?.appVersion) filter.appVersion = f.appVersion;
    if (f?.dateFrom || f?.dateTo) filter.reviewDate = {
      ...(f.dateFrom ? { $gte: new Date(f.dateFrom) } : {}), ...(f.dateTo ? { $lte: new Date(f.dateTo) } : {}),
    };
    // Ownership filters are INSIDE the first stage, not just a later $match.
    // Inclusion projection excludes vectors and stale indexed text/metadata.
    const hits = await AIEvidenceModel.collection.aggregate([
      { $vectorSearch: { index: REVIEW_VECTOR_INDEX, path: 'vector', queryVector: request.queryVector,
        numCandidates: CANDIDATES, limit: EVIDENCE_LIMIT, filter } },
      { $project: { _id: 1, score: { $meta: 'vectorSearchScore' } } },
    ], { maxTimeMS: 3000 }).toArray();
    const ranked = hits.filter(hit => typeof hit._id === 'string' && /^[a-f\d]{64}$/.test(hit._id) &&
      typeof hit.score === 'number' && Number.isFinite(hit.score) && hit.score >= minScore && hit.score <= 1)
      .sort((a, b) => b.score - a.score).slice(0, EVIDENCE_LIMIT);
    // Search indexes are eventually consistent. Re-read live evidence and source
    // records; an indexed hit is not authorization or proof of current content.
    const evidence = ranked.length ? await AIEvidenceModel.find({ _id: { $in: ranked.map(hit => hit._id) },
      tenantId, appId: { $in: apps }, sourceType: 'review', profileId: PROFILE_ID, status: 'ready',
      model: EMBEDDING_PROFILE.model, dimensions: EMBEDDING_PROFILE.dimensions, pipelineVersion: EMBEDDING_PROFILE.pipelineVersion,
    }).select({ _id: 1, tenantId: 1, appId: 1, sourceId: 1, sourceContentHash: 1, inputHash: 1 }).lean() : [];
    const sources = evidence.length ? await ReviewModel.find({ _id: { $in: evidence.map(row => row.sourceId) },
      user: tenantId, appId: { $in: apps } }).select({ _id: 1, user: 1, appId: 1, comment: 1, rating: 1, quest: 1,
      date: 1, appVersion: 1, sourceStore: 1, sourceReviewId: 1, sourceUrl: 1 }).lean() : [];
    const byEvidence = new Map(evidence.map(row => [String(row._id), row]));
    const byReview = new Map(sources.map(row => [String(row._id), row]));
    const seen = new Set<string>(), results: RetrievedReview[] = [];
    for (const hit of ranked) {
      const row = byEvidence.get(String(hit._id)), review = row && byReview.get(String(row.sourceId));
      if (!row || !review || seen.has(String(review._id)) || String(row.tenantId) !== String(tenantId) ||
          String(review.user) !== String(tenantId) || String(row.appId) !== String(review.appId) ||
          !request.appIds.includes(String(review.appId)) || typeof review.comment !== 'string' || !currentFilters(review, f)) continue;
      try {
        if (row.sourceContentHash !== reviewHash(review.comment) || row.inputHash !== embeddingInput(review.comment).inputHash) continue;
      } catch { continue; }
      seen.add(String(review._id));
      results.push({ reviewId: String(review._id), appId: String(review.appId), text: review.comment,
        score: hit.score, rating: review.rating, date: new Date(review.date).toISOString(),
        ...(review.quest ? { category: review.quest } : {}), ...(review.appVersion ? { appVersion: review.appVersion } : {}),
        source: sourceReference(review) });
      if (results.length === FINAL_LIMIT) break;
    }
    const currentOwner = await UserModel.findOne({ _id: tenantId, uid: actorUid }).select({ 'apps._id': 1 }).lean();
    if (!authorizedApps(currentOwner, request.appIds)) throw new RequestError('App access denied', 403);
    return results;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('Semantic search is unavailable', 503);
  }
}
