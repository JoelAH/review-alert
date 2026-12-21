import mongoose from 'mongoose';
const authorize = jest.fn(), investigate = jest.fn();
jest.mock('../access', () => ({ authorizeAssistant: authorize }));
jest.mock('../service', () => ({ investigateFeedback: investigate }));
jest.mock('../../jobs/storage-budget', () => ({ ensureStorageBudget: async () => {} }));
const { submitAssistant, workAssistant, readAssistant } = require('../runs');
const tenant = new mongoose.Types.ObjectId('b'.repeat(24)), app = 'a'.repeat(24);
const input = { requestId: '11111111-1111-4111-8111-111111111111', appIds: [app], question: 'Login complaints?', mode: 'statistics', includeDocuments: false };
let previous: any, original: NodeJS.ProcessEnv, records: Record<string, Map<string, any>>;
function value(row: any, key: string) { return key.split('.').reduce((result, part) => result?.[part], row); }
function match(row: any, filter: any) {
  return row && Object.entries(filter).every(([key, target]: [string, any]) => {
    const actual = value(row, key);
    if (target && typeof target === 'object' && !(target instanceof Date) && !target._bsontype) {
      return Object.entries(target).every(([op, expected]: [string, any]) => {
        if (op === '$gt') return actual > expected; if (op === '$gte') return actual >= expected;
        if (op === '$lt') return actual < expected; if (op === '$lte') return actual <= expected;
        if (op === '$ne') return String(actual) !== String(expected);
        if (op === '$exists') return (actual !== undefined) === expected;
        throw new Error(`Unsupported filter ${op}`);
      });
    }
    return String(actual) === String(target);
  });
}
function update(row: any, changes: any) {
  for (const [path, val] of Object.entries(changes.$set || {})) {
    const keys = path.split('.'), last = keys.pop()!; const target = keys.reduce((ref, key) => ref[key] ||= {}, row); target[last] = val;
  }
  for (const [path, val] of Object.entries(changes.$inc || {})) row[path] = (row[path] || 0) + Number(val);
  for (const path of Object.keys(changes.$unset || {})) delete row[path];
}
function collection(name: string) {
  const store = records[name] ||= new Map(); const find = (filter: any) => [...store.values()].find(row => match(row, filter));
  return {
    findOne: async filter => { const row = find(filter); return row ? { ...row } : null; },
    updateOne: async (filter, changes, options?) => {
      let row = find(filter);
      if (!row && options?.upsert) { row = { _id: filter._id, ...changes.$setOnInsert }; store.set(row._id, row); }
      if (!row) return { matchedCount: 0, modifiedCount: 0 }; update(row, changes); return { matchedCount: 1, modifiedCount: 1 };
    },
    findOneAndUpdate: async (filter, changes) => { const row = find(filter); if (!row) return null; update(row, changes); return { ...row }; },
    insertOne: async row => { if (store.has(row._id)) throw { code: 11000 }; store.set(row._id, { ...row }); },
  };
}
beforeEach(() => {
  original = { ...process.env }; process.env.AI_ASSISTANT_ENABLED = 'true';
  previous = mongoose.connection.db; records = {};
  (mongoose.connection as any).db = { collection };
  authorize.mockReset().mockResolvedValue(tenant);
  investigate.mockReset().mockResolvedValue({ insufficientEvidence: true, claims: [], evidence: [], statistics: { total: 0 } });
});
afterEach(() => { (mongoose.connection as any).db = previous; process.env = original; });
it('reuses identical request IDs and rejects changed content without adding a second run', async () => {
  const first = await submitAssistant('owner', input), second = await submitAssistant('owner', input);
  expect(second.runId).toBe(first.runId); expect(records.assistant_runs.size).toBe(1);
  await expect(submitAssistant('owner', { ...input, question: 'changed' })).rejects.toMatchObject({ statusCode: 409 });
});
it('enforces one active run per tenant without trusting caller tenant overrides', async () => {
  await submitAssistant('owner', input);
  await expect(submitAssistant('owner', { ...input, requestId: '22222222-2222-4222-8222-222222222222' })).rejects.toMatchObject({ statusCode: 429 });
  await expect(submitAssistant('owner', { ...input, tenantId: 'foreign' })).rejects.toMatchObject({ statusCode: 400 });
});
it('allows only one worker to claim a run, including duplicate concurrent Lambda events', async () => {
  const run = await submitAssistant('owner', input);
  await Promise.all([workAssistant(run.runId, Date.now() + 100000), workAssistant(run.runId, Date.now() + 100000)]);
  expect(investigate).toHaveBeenCalledTimes(1);
  expect((await readAssistant('owner', run.runId)).status).toBe('completed');
});
it('never retries failed or crashed running work that may already have spent credits', async () => {
  const run = await submitAssistant('owner', input); investigate.mockRejectedValueOnce(new Error('unknown billing'));
  await workAssistant(run.runId, Date.now() + 100000); await workAssistant(run.runId, Date.now() + 100000);
  expect(investigate).toHaveBeenCalledTimes(1); expect((await readAssistant('owner', run.runId)).status).toBe('failed');
  records.assistant_runs.get(run.runId).status = 'running';
  await workAssistant(run.runId, Date.now() + 100000); expect(investigate).toHaveBeenCalledTimes(1);
});
it('denies foreign actor IDs, changed ownership and expired reads', async () => {
  const run = await submitAssistant('owner', input);
  await expect(readAssistant('foreign', run.runId)).rejects.toMatchObject({ statusCode: 404 });
  authorize.mockResolvedValueOnce(new mongoose.Types.ObjectId('c'.repeat(24)));
  await expect(readAssistant('owner', run.runId)).rejects.toMatchObject({ statusCode: 404 });
  records.assistant_runs.get(run.runId).expiresAt = new Date(0);
  await expect(readAssistant('owner', run.runId)).rejects.toMatchObject({ statusCode: 404 });
});
it('publishes nothing if cancellation revokes the run while the model is working', async () => {
  const run = await submitAssistant('owner', input);
  investigate.mockImplementationOnce(async (_actor, _request, _deadline, register) => {
    await register([{ reference: { documentId: '33333333-3333-4333-8333-333333333333' } }]);
    records.assistant_runs.get(run.runId).status = 'revoked'; return { claims: ['must not publish'] };
  });
  await workAssistant(run.runId, Date.now() + 100000);
  expect(records.assistant_runs.get(run.runId).result).toBeUndefined();
  expect((await readAssistant('owner', run.runId)).status).toBe('revoked');
});
it('withholds a completed answer after its original review is removed', async () => {
  const run = await submitAssistant('owner', input);
  const saved = records.assistant_runs.get(run.runId); saved.status = 'completed';
  saved.result = { evidence: [{ id: 'E1', kind: 'review', reference: { appId: app, reviewId: 'c'.repeat(24), contentHash: 'old' } }] };
  const { ReviewModel } = require('../../models/review');
  jest.spyOn(ReviewModel, 'findOne').mockReturnValue({ select: () => ({ maxTimeMS: () => ({ lean: async () => null }) }) });
  expect(await readAssistant('owner', run.runId)).toMatchObject({ status: 'sources_changed' });
});
export {};
