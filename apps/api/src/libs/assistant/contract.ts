import { z } from 'zod';
import { ReviewVectorSearchSchema } from '../search/retrieve-reviews';

export const AssistantInput = z.strictObject({
  requestId: z.uuid(), appIds: z.array(z.string().regex(/^[a-f0-9]{24}$/)).min(1).max(5)
    .refine(ids => new Set(ids).size === ids.length),
  question: z.string().trim().min(1).max(1000),
  mode: z.enum(['investigate', 'statistics']).default('investigate'),
  includeDocuments: z.boolean().default(true), filters: ReviewVectorSearchSchema.shape.filters,
});
export type AssistantRequest = z.infer<typeof AssistantInput>;
export const GroundedAnswer = z.strictObject({
  insufficientEvidence: z.boolean(),
  claims: z.array(z.strictObject({ text: z.string().trim().min(1).max(600),
    evidenceIds: z.array(z.string().regex(/^E\d{1,2}$/)).min(1).max(5) })).max(8),
});
export type Evidence = { id: string; kind: 'review' | 'document'; text: string;
  reference: { appId: string; reviewId?: string; documentId?: string; filename?: string;
    revision?: number; chunkSetId?: string; chunkOrdinal?: number; heading?: string; page?: number; contentHash?: string } };
export type Answer = z.infer<typeof GroundedAnswer>;
