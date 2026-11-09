import { Types } from 'mongoose';
import { ReviewModel } from '@libs/models/review';
import { AIError, safeAIError } from '@libs/ai/errors';
import { validateInputs, validateResults } from '@libs/ai/classification-schema';
import type { AIContext, ReviewInput } from '@libs/ai/classification-schema';
import { classifyReviews } from './classify';

export type CollectedReview = ReviewInput & { appId: string };

export async function analyzeReviews(reviews: CollectedReview[], context: AIContext) {
  if (!reviews.length) return [];
  const apps = new Map(reviews.map(review => [review.id.toLowerCase(), review.appId]));
  if (reviews.some(review => !Types.ObjectId.isValid(review.id) || !context.appIds.includes(review.appId))) throw new AIError('AI_INVALID_INPUT');
  try {
    const input = validateInputs(reviews.map(({ id, text }) => ({ id, text })));
    const classified = await classifyReviews(input, context);
    // Validate the whole response again at the persistence boundary, before any write.
    const safe = validateResults({ results: classified }, input);
    const updated = [];
    for (const result of safe) {
      const review = await ReviewModel.findOneAndUpdate({
        _id: new Types.ObjectId(result.id), user: new Types.ObjectId(context.tenantId),
        appId: new Types.ObjectId(apps.get(result.id)!),
      }, {
        $set: { sentiment: result.sentiment, quest: result.category, priority: result.priority,
          summary: result.summary, analysisStatus: 'classified', updatedAt: new Date() },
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
    }, { $set: { analysisStatus: ['AI_DISABLED', 'AI_QUOTA_EXCEEDED', 'AI_USAGE_UNAVAILABLE', 'AI_TIME_BUDGET'].includes(code) ? 'deferred' : 'failed', analysisErrorCode: code } });
    } catch { throw new AIError('AI_PERSISTENCE_FAILED'); }
    throw error instanceof AIError ? error : new AIError(code);
  }
}
