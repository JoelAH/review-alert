import type { mongo } from 'mongoose';
import { z } from 'zod';
import { documentEmbeddingInput, embeddingInput, DOCUMENT_PROFILE_ID } from '../libs/ingestion/identity';
import { DOCUMENT_DEMO } from './document-staging';

const ApprovalSchema = z.strictObject({
  runId: z.uuid(), tenantId: z.string().regex(/^[a-f0-9]{24}$/), appId: z.string().regex(/^[a-f0-9]{24}$/),
  actorHash: z.string().regex(/^[a-f0-9]{64}$/), expiresAt: z.date(),
  documentId: z.uuid().optional(),
});
// Internal operator-approved scope, never a request-body or model-supplied value.
export type DemoApproval = z.infer<typeof ApprovalSchema>;
export type DemoStage = 'document' | 'query';
type Attempt = { state: 'calling' | 'succeeded' | 'uncertain'; inputHash: string; tokenBound: number; at: Date };
type Run = DemoApproval & { _id: string; profileId: string; maxCalls: number; maxTokens: number;
  calls: number; tokens: number; blocked: boolean; attempts: Partial<Record<DemoStage, Attempt>> };

/** Budget primitive only: no connection, CLI, provider, fixture writes or API wiring. */
export function documentDemoBudget(db: mongo.Db, suppliedApproval: DemoApproval, now = () => new Date()) {
  const approval = ApprovalSchema.parse(suppliedApproval);
  if (db.databaseName !== DOCUMENT_DEMO.database) throw new Error('DEMO_ISOLATED_DATABASE_REQUIRED');
  const collection = db.collection<Run>('document_demo_runs');
  const binding = { ...approval, _id: `document-demo-v1:${approval.runId}`, profileId: DOCUMENT_PROFILE_ID,
    maxCalls: DOCUMENT_DEMO.maxModelCalls, maxTokens: DOCUMENT_DEMO.maxInputTokens };
  const active = () => {
    const remaining = approval.expiresAt.getTime() - now().getTime();
    if (remaining <= 0 || remaining > 3600000) throw new Error('DEMO_APPROVAL_EXPIRED_OR_INVALID');
  };
  return {
    async open() {
      active();
      try {
        await collection.updateOne({ _id: binding._id }, { $setOnInsert: {
          ...binding, calls: 0, tokens: 0, blocked: false, attempts: {},
        } }, { upsert: true });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw new Error('DEMO_LEDGER_UNAVAILABLE');
      }
      // Reopening cannot reset counters, change scope, or extend approval expiry.
      let existing: unknown;
      try { existing = await collection.findOne(binding, { projection: { _id: 1 } }); }
      catch { throw new Error('DEMO_LEDGER_UNAVAILABLE'); }
      if (!existing) throw new Error('DEMO_APPROVAL_MISMATCH');
    },
    // Trusted runtime calls this only after the real embedding service confirms
    // complete. Cache hits need no paid document attempt before query admission.
    async confirmDocumentReady() {
      active();
      const input = documentEmbeddingInput(DOCUMENT_DEMO.text);
      try {
        await collection.updateOne({ ...binding, blocked: false, 'attempts.document': { $exists: false },
          expiresAt: { $eq: approval.expiresAt, $gt: now() } }, { $set: { 'attempts.document': {
          state: 'succeeded', inputHash: input.inputHash, tokenBound: 0, at: now(),
        } } });
      } catch { throw new Error('DEMO_COMPLETION_UNCERTAIN_NO_RETRY'); }
    },
    async execute<T>(stage: DemoStage, text: string, providerOnce: (input: string) => Promise<T>): Promise<T> {
      active();
      if (stage !== 'document' && stage !== 'query') throw new Error('DEMO_INVALID_STAGE');
      const prepare = stage === 'document' ? documentEmbeddingInput : embeddingInput;
      const input = prepare(text);
      const expected = prepare(stage === 'document' ? DOCUMENT_DEMO.text : DOCUMENT_DEMO.query);
      if (input.inputHash !== expected.inputHash) throw new Error('DEMO_FIXED_INPUT_REQUIRED');
      const path = `attempts.${stage}`;
      const at = now();
      // One atomic admission consumes the whole conservative bound BEFORE calling.
      // The stage key cannot be reused, including after a crash or lost DB response.
      let admitted: Run | null;
      try {
        admitted = await collection.findOneAndUpdate({ ...binding, expiresAt: { $eq: approval.expiresAt, $gt: at },
          blocked: false, calls: { $lt: binding.maxCalls }, tokens: { $lte: binding.maxTokens - input.tokenBound },
          [path]: { $exists: false }, ...(stage === 'query' ? { 'attempts.document.state': 'succeeded' } : {}),
        }, { $inc: { calls: 1, tokens: input.tokenBound },
          $set: { [path]: { state: 'calling', inputHash: input.inputHash, tokenBound: input.tokenBound, at } },
        }, { returnDocument: 'after', includeResultMetadata: false });
      } catch { throw new Error('DEMO_ADMISSION_UNCERTAIN'); }
      if (!admitted) throw new Error('DEMO_ATTEMPT_DENIED');
      let result: T;
      try { result = await providerOnce(input.text); }
      catch {
        await collection.updateOne({ ...binding, [`${path}.state`]: 'calling' }, {
          $set: { [`${path}.state`]: 'uncertain', blocked: true },
        }).catch(() => undefined);
        throw new Error('DEMO_PROVIDER_UNCERTAIN_NO_RETRY');
      }
      try {
        const saved = await collection.updateOne({ ...binding, [`${path}.state`]: 'calling' }, {
          $set: { [`${path}.state`]: 'succeeded' },
        });
        if (saved.matchedCount !== 1) throw new Error('not saved');
      } catch { throw new Error('DEMO_COMPLETION_UNCERTAIN_NO_RETRY'); }
      return result;
    },
  };
}
