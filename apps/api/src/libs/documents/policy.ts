import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { z } from 'zod';
import { RequestError } from '../security/auth';

export const DOCUMENT_LIMITS = { fileBytes: 5 * 1024 * 1024, tenantBytes: 50 * 1024 * 1024, tenantDocuments: 20 } as const;
export const DocumentDraftSchema = z.strictObject({
  appId: z.string().regex(/^[a-f\d]{24}$/i).transform(id => id.toLowerCase()),
  filename: z.string().trim().min(1).max(180).refine(name => !/[\/\\\u0000-\u001f\u007f]/.test(name)),
  contentType: z.enum(['application/pdf', 'text/plain', 'text/markdown']),
  sizeBytes: z.number().int().min(1).max(DOCUMENT_LIMITS.fileBytes),
}).refine(value => {
  const match = value.filename.match(/^(.+)\.(pdf|txt|md)$/i);
  if (!match || !match[1].replace(/\./g, '').trim()) return false;
  const extension = match[2].toLowerCase();
  return extension === 'pdf' ? value.contentType === 'application/pdf' :
    extension === 'txt' ? value.contentType === 'text/plain' : ['text/plain', 'text/markdown'].includes(value.contentType);
});
export type DocumentDraftInput = z.infer<typeof DocumentDraftSchema>;

// Preliminary upload-envelope checks ONLY. PDF validity/page counts/encryption,
// extraction limits and malware handling belong to the bounded ingestion worker.
// A passing file is never marked ready for retrieval by this function.
export function inspectDocumentUpload(input: unknown, bytes: Buffer) {
  const parsed = DocumentDraftSchema.safeParse(input);
  if (!parsed.success || !Buffer.isBuffer(bytes) || bytes.length !== parsed.data.sizeBytes || bytes.length > DOCUMENT_LIMITS.fileBytes) {
    throw new RequestError('Invalid document upload', 400);
  }
  const type = parsed.data.filename.split('.').pop()!.toLowerCase();
  if (type === 'pdf') {
    if (!/^%PDF-(?:1\.[0-7]|2\.0)/.test(bytes.subarray(0, 8).toString('ascii')) ||
        !/%%EOF\s*$/.test(bytes.subarray(Math.max(0, bytes.length - 1024)).toString('latin1'))) {
      throw new RequestError('Invalid PDF envelope', 400);
    }
  } else {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new RequestError('Document must be UTF-8 text', 400); }
    if (!text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) throw new RequestError('Invalid text document', 400);
  }
  return { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length,
    format: type as 'pdf' | 'txt' | 'md', status: 'envelope-checked' as const };
}
