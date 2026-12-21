import { createHash } from 'node:crypto';
import { z } from 'zod';
import { redactReview } from '../ai/classification-schema';
import { AIError } from '../ai/errors';

export const hash = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const normalizedText = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
export const reviewHash = (text: string) => hash('review-text-v1', normalizedText(text));
export const EMBEDDING_PROFILE = { provider: 'openai', model: 'text-embedding-3-small', dimensions: 512, pipelineVersion: 'review-redacted-nfc-v1' } as const;
export const PROFILE_ID = hash(EMBEDDING_PROFILE);
export const DOCUMENT_EMBEDDING_PROFILE = { ...EMBEDDING_PROFILE, pipelineVersion: 'document-redacted-nfc-v1' } as const;
export const DOCUMENT_PROFILE_ID = hash(DOCUMENT_EMBEDDING_PROFILE);
export function documentEmbeddingInput(text: string) {
  const input = embeddingInput(text);
  return { ...input, inputHash: hash(DOCUMENT_EMBEDDING_PROFILE, input.text) };
}
export function embeddingInput(text: string) {
  const input = normalizedText(redactReview(normalizedText(text)));
  // Byte count is a conservative admission bound, not an exact tokenizer count.
  const tokenBound = Buffer.byteLength(input, 'utf8') + 16;
  if (!input || tokenBound > 8000) throw new AIError('AI_INVALID_INPUT');
  return { text: input, inputHash: hash(EMBEDDING_PROFILE, input), tokenBound };
}

export const SourceReviewSchema = z.strictObject({
  name: z.string().trim().min(1).max(300), comment: z.string().min(1).max(20000).refine(text => !!text.trim()),
  date: z.date(), rating: z.number().int().min(1).max(5), sourceReviewId: z.string().min(1).max(500).optional(),
  sourceUpdatedAt: z.date().optional(), appVersion: z.string().max(100).optional(), sourceUrl: z.string().url(),
});
export type SourceReview = z.infer<typeof SourceReviewSchema>;
export type ReviewOwner = { tenantId: string; appId: string; store: string; externalAppId: string; actorUid?: string; notifyOwner?: boolean };
export function sourceIdentity(owner: ReviewOwner, review: SourceReview) {
  // Without a platform ID, edits cannot be reliably linked. Preserve separate
  // content instead of silently merging different reviews by reviewer name.
  return hash('source-v1', owner.tenantId.toLowerCase(), owner.appId.toLowerCase(), owner.store, owner.externalAppId,
    review.sourceReviewId ? ['id', review.sourceReviewId] : ['fallback', review.name, review.date.toISOString(), normalizedText(review.comment)]);
}
