import { z } from 'zod';
import { AIUsageModel } from '../models/ai-usage';
import { assertAIOwner, usageBudgetConfig } from '../ai/config';
import { invokeEmbeddings } from '../ai/embeddings';
import { AIError } from '../ai/errors';
import { observeModelOperation } from '../ai/observability';
import { cancelUsage, reserveUsage, settleUsage } from '../ai/usage';
import { EMBEDDING_PROFILE, PROFILE_ID, embeddingInput, hash } from '../ingestion/identity';
import { RequestError } from '../security/auth';
import { authorizeReviewSearch, retrieveReviews, ReviewVectorSearchSchema } from './retrieve-reviews';
import { reviewRetrievalSettings } from './settings';

export const SearchReviewsSchema = ReviewVectorSearchSchema.omit({ queryVector: true, profileId: true })
  .extend({ query: z.string().trim().min(1).max(1000) });

// Best-effort warm-Lambda cache, bounded in size and lifetime. Store vectors only,
// never queries or review results. Every request still authorizes and uses quotas.
const cache = new Map<string, { vector: number[]; expiresAt: number }>();
const CACHE_MS = 5 * 60000, CACHE_LIMIT = 100;

// Fixed UTC minute window shared across Lambda instances via existing ai_usage.
// Expired counters are removed by the existing scheduled usage cleanup.
async function admitSearch(tenantId: string) {
  const id = `search-minute:${tenantId}:${Math.floor(Date.now() / 60000)}`;
  try {
    try {
      await AIUsageModel.updateOne({ _id: id }, { $setOnInsert: {
        requests: 0, expiresAt: new Date(Date.now() + 120000),
      } }, { upsert: true, maxTimeMS: 500 });
    } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
    const admitted = await AIUsageModel.findOneAndUpdate({ _id: id, requests: { $lt: 10 } },
      { $inc: { requests: 1 } }, { new: true, maxTimeMS: 500 });
    if (!admitted) throw new AIError('AI_QUOTA_EXCEEDED');
  } catch (error) {
    if (error instanceof AIError) throw error;
    throw new AIError('AI_USAGE_UNAVAILABLE');
  }
}

export async function searchReviews(actorUid: string, input: unknown, deadlineAt: number) {
  const parsed = SearchReviewsSchema.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid semantic search request', 400);
  reviewRetrievalSettings(); // Reject a bad score policy before any paid embedding.
  const { query, ...scope } = parsed.data;
  const prepared = embeddingInput(query);
  if (prepared.tokenBound > 2048) throw new RequestError('Search question is too long', 400);
  const requireTime = (milliseconds: number) => {
    if (!Number.isFinite(deadlineAt) || Date.now() + milliseconds > deadlineAt) throw new AIError('AI_TIME_BUDGET');
  };
  requireTime(5000);
  const tenantId = String(await authorizeReviewSearch(actorUid, scope.appIds));
  // Query embedding is independent of ingestion flags and storage-capacity flags:
  // it writes no evidence vectors. Shared provider/budget controls still apply.
  assertAIOwner(actorUid);
  const config = { ...usageBudgetConfig(), model: EMBEDDING_PROFILE.model, pricing: 'embedding' as const };
  await admitSearch(tenantId);
  const context = { actorUid, tenantId, appIds: scope.appIds, deadlineAt };
  const key = hash('search-query-v1', tenantId, actorUid, PROFILE_ID, prepared.inputHash);
  for (const [id, entry] of cache) if (entry.expiresAt <= Date.now()) cache.delete(id);
  const cached = cache.get(key);
  // Cache hits spend no model tokens but still consume the shared request cap.
  const reservation = await reserveUsage(context, config, { inputTokens: cached ? 0 : prepared.tokenBound, outputTokens: 0 });
  let providerStarted = false, settled = false;
  let vector: number[];
  try {
    if (cached) {
      await settleUsage(reservation, { inputTokens: 0, outputTokens: 0 });
      settled = true;
      vector = cached.vector;
    } else {
      const result = await observeModelOperation(context, 1, config, async attempt => {
        requireTime(20000); // 15s provider timeout plus settlement/retrieval headroom.
        providerStarted = true;
        const response = await attempt(1, 0, () => invokeEmbeddings([prepared.text]));
        await settleUsage(reservation, response.usage);
        settled = true;
        return response;
      }, 'search.embedding');
      vector = result.vectors[0];
      if (!ReviewVectorSearchSchema.safeParse({ ...scope, queryVector: vector, profileId: PROFILE_ID }).success) {
        throw new AIError('AI_INVALID_OUTPUT');
      }
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
      cache.set(key, { vector, expiresAt: Date.now() + CACHE_MS });
    }
  } catch (error) {
    // Never refund a call whose billing is uncertain; no automatic paid retries.
    if (!settled) await (providerStarted ? settleUsage(reservation) : cancelUsage(reservation)).catch(() => undefined);
    throw error;
  }
  requireTime(5000);
  const reviews = await retrieveReviews(actorUid, { ...scope, profileId: PROFILE_ID, queryVector: vector });
  return { reviews, mode: 'semantic', complete: false, embeddingCacheHit: !!cached };
}
