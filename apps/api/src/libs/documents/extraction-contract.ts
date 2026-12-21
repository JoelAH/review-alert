import { z } from 'zod';

// Version changes invalidate derived text, independently of embedding models.
export const EXTRACTION_PROFILE = 'text-v1-unpdf1.9.1-utf8-2000-300';
export const EXTRACTION_LIMITS = { pages: 100, textBytes: 100000, chunks: 300, chunkBytes: 2000, overlapBytes: 300, timeoutMs: 20000 } as const;
export const ExtractionCode = z.enum(['DOCUMENT_INVALID', 'DOCUMENT_ENCRYPTED', 'DOCUMENT_NO_TEXT', 'DOCUMENT_LIMIT', 'DOCUMENT_TIMEOUT', 'DOCUMENT_PARSE_FAILED']);
export type ExtractionCode = z.infer<typeof ExtractionCode>;
export class ExtractionError extends Error {
  constructor(public readonly code: ExtractionCode) { super(code); }
}
export const ExtractionResult = z.object({
  profile: z.literal(EXTRACTION_PROFILE),
  pageCount: z.number().int().min(0).max(EXTRACTION_LIMITS.pages),
  emptyPages: z.array(z.number().int().min(1).max(EXTRACTION_LIMITS.pages)).max(EXTRACTION_LIMITS.pages),
  textBytes: z.number().int().positive().max(EXTRACTION_LIMITS.textBytes),
  chunks: z.array(z.object({
    ordinal: z.number().int().min(0), text: z.string().min(1).refine(s => Buffer.byteLength(s) <= EXTRACTION_LIMITS.chunkBytes),
    sha256: z.string().regex(/^[a-f\d]{64}$/), page: z.number().int().positive().optional(), heading: z.string().max(300).optional(),
  }).strict()).min(1).max(EXTRACTION_LIMITS.chunks),
}).strict();
export type ExtractedDocument = z.infer<typeof ExtractionResult>;
