import { Worker } from 'node:worker_threads';
import { resolve } from 'node:path';
import { ExtractionCode, ExtractionError, ExtractionResult, EXTRACTION_LIMITS, ExtractedDocument } from './extraction-contract';

// Separate thread permits termination even while a parser blocks its event loop.
// A heap limit is not a cap on all native/ArrayBuffer memory; Lambda is the outer
// resource boundary. Do not describe this as an untrusted-code sandbox.
export async function extractDocument(bytes: Buffer, format: 'pdf' | 'text' | 'markdown'): Promise<ExtractedDocument> {
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new ExtractionError('DOCUMENT_LIMIT');
  return new Promise((resolveResult, reject) => {
    const worker = new Worker(resolve(process.cwd(), '.document-worker/extract.cjs'), {
      workerData: { bytes, format }, env: {}, stdout: true, stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    worker.stdout.resume(); worker.stderr.resume(); // Discard parser messages containing source text.
    let settled = false;
    const finish = async (error?: ExtractionError, result?: ExtractedDocument) => {
      if (settled) return;
      settled = true; clearTimeout(timer); await worker.terminate().catch(() => undefined);
      if (error) reject(error); else resolveResult(result!);
    };
    const timer = setTimeout(() => { void finish(new ExtractionError('DOCUMENT_TIMEOUT')); }, EXTRACTION_LIMITS.timeoutMs);
    worker.once('message', message => {
      const result = ExtractionResult.safeParse(message?.result);
      if (result.success) void finish(undefined, result.data);
      else {
        const code = ExtractionCode.safeParse(message?.code);
        void finish(new ExtractionError(code.success ? code.data : 'DOCUMENT_PARSE_FAILED'));
      }
    });
    worker.once('error', () => { void finish(new ExtractionError('DOCUMENT_PARSE_FAILED')); });
    worker.once('exit', () => { if (!settled) void finish(new ExtractionError('DOCUMENT_PARSE_FAILED')); });
  });
}
