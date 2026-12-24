import { Types } from 'mongoose';
import { ReviewModel } from '@libs/models/review';
import { AIError, safeAIError, analysisFailureStatus } from '@libs/ai/errors';
import { validateInputs, validateResults } from '@libs/ai/classification-schema';
import type { AIContext, ReviewInput } from '@libs/ai/classification-schema';
import { classifyReviews } from './classify';

export type CollectedReview = ReviewInput & { appId: string; contentHash?: string };

export async function analyzeReviews(reviews: CollectedReview[], context: AIContext, plan?: import('../jobs/classification-policy').ClassificationPlan) {
  if (!reviews.length) return [];
  const apps = new Map(reviews.map(review => [review.id.toLowerCase(), review.appId]));
  const hashes = new Map(reviews.map(review => [review.id.toLowerCase(), review.contentHash]));
  if (reviews.some(review => !Types.ObjectId.isValid(review.id) || !context.appIds.includes(review.appId))) throw new AIError('AI_INVALID_INPUT');
  try {
    const input = validateInputs(reviews.map(({ id, text }) => ({ id, text })));
    const classified = await classifyReviews(input, context, plan);
    // Validate the whole response again at the persistence boundary, before any write.
    const safe = validateResults({ results: classified }, input);
    const updated = [];
    for (const result of safe) {
      const review = await ReviewModel.findOneAndUpdate({
        _id: new Types.ObjectId(result.id), user: new Types.ObjectId(context.tenantId),
        appId: new Types.ObjectId(apps.get(result.id)!),
        ...(hashes.get(result.id) ? { contentHash: hashes.get(result.id) } : {}),
      }, {
        $set: { sentiment: result.sentiment, quest: result.category, priority: result.priority,
          summary: result.summary, analysisStatus: 'classified', updatedAt: new Date(),
          ...(hashes.get(result.id) ? { analysisContentHash: hashes.get(result.id) } : {}) },
        $unset: { analysisErrorCode: 1 },
      }, { new: true, runValidators: true });
      if (review) updated.push(review);
    }
    return updated;
  } catch (error) {
    const code = error instanceof AIError ? safeAIError(error) : 'AI_PERSISTENCE_FAILED';
    try { await ReviewModel.updateMany({
      _id: { $in: reviews.map(review => new Types.ObjectId(review.id)) },
      user: new Types.ObjectId(context.tenantId),
      appId: { $in: context.appIds.map(id => new Types.ObjectId(id)) },
      // Never downgrade a result already persisted before a later storage failure.
      analysisStatus: { $ne: 'classified' },
      ...(reviews.some(r => r.contentHash) ? { $or: reviews.map(r => ({ _id: new Types.ObjectId(r.id),
        ...(r.contentHash ? { contentHash: r.contentHash } : {}) })) } : {}),
    }, { $set: { analysisStatus: analysisFailureStatus(code), analysisErrorCode: code } });
    } catch { throw new AIError('AI_PERSISTENCE_FAILED'); }
    throw error instanceof AIError ? error : new AIError(code);
  }
}
