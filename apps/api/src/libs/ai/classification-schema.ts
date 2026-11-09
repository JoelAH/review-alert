import { z } from 'zod';
import { AIError } from './errors';

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
export const ReviewInputSchema = z.strictObject({ id: objectId, text: z.string().trim().min(1).max(4000) });
export const AIContextSchema = z.strictObject({
  tenantId: objectId,
  actorUid: z.string().min(1).max(128),
  appIds: z.array(objectId).min(1).max(50),
  deadlineAt: z.number().int().positive().optional(),
});
export type AIContext = z.infer<typeof AIContextSchema>;
export type ReviewInput = z.infer<typeof ReviewInputSchema>;

export const ClassificationSchema = z.strictObject({
  id: objectId,
  sentiment: z.enum(['POSITIVE', 'NEUTRAL', 'NEGATIVE']),
  category: z.enum(['BUG', 'FEATURE_REQUEST', 'UI', 'PERFORMANCE', 'PRICING', 'ONBOARDING', 'OTHER']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  summary: z.string().trim().min(1).max(300),
});
export const ClassificationResponseSchema = z.strictObject({ results: z.array(ClassificationSchema).max(100) });
export type ReviewClassification = z.infer<typeof ClassificationSchema>;

export function validateInputs(reviews: unknown): ReviewInput[] {
  const result = z.array(ReviewInputSchema).max(100).safeParse(reviews);
  if (!result.success || new Set(result.data.map(r => r.id.toLowerCase())).size !== result.data.length) {
    throw new AIError('AI_INVALID_INPUT');
  }
  return result.data.map(review => ({ ...review, id: review.id.toLowerCase() }));
}

export function validateResults(output: unknown, reviews: ReviewInput[]): ReviewClassification[] {
  const result = ClassificationResponseSchema.safeParse(output);
  if (!result.success || result.data.results.length !== reviews.length) throw new AIError('AI_INVALID_OUTPUT');
  const byId = new Map(result.data.results.map(r => [r.id.toLowerCase(), { ...r, id: r.id.toLowerCase() }]));
  if (byId.size !== reviews.length || reviews.some(review => !byId.has(review.id))) throw new AIError('AI_INVALID_OUTPUT');
  return reviews.map(review => byId.get(review.id)!);
}

export function redactReview(text: string) {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/\bsk-[a-zA-Z0-9_-]{12,}\b/g, '[api-key]')
    .replace(/\bBearer\s+[a-zA-Z0-9._~+\/-]+/gi, 'Bearer [redacted]');
}
