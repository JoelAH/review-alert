import { AIRunModel } from '../../models/ai-run';
import { saveClassificationRun, pruneAIRuns, AI_RUN_RETENTION_DAYS } from '../run-history';
import type { AIErrorCode } from '../errors';

const run = { executionId: 'c8d9153a-046b-44b2-a84f-377063a98d2d', tenantId: '507f1f77bcf86cd799439011',
  model: 'gpt-6-luna', reviewCount: 10, attempts: 2, retries: 1, inputTokens: 100, outputTokens: 20,
  unknownUsageAttempts: 1, estimatedKnownCostUsd: 0.00002, startedAt: 1000, completedAt: 2000 };

beforeEach(() => {
  jest.spyOn(AIRunModel, 'updateOne').mockResolvedValue({} as any);
  jest.spyOn(AIRunModel, 'deleteMany').mockResolvedValue({ deletedCount: 3 } as any);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

it('accepts backward-compatible search embedding history with embedding version metadata', async () => {
  await saveClassificationRun({ ...run, operation: 'search.embedding', model: 'text-embedding-3-small', reviewCount: 0 });
  const record = (AIRunModel.updateOne as jest.Mock).mock.calls[0][1].$setOnInsert;
  expect(record).toMatchObject({ operation: 'search.embedding', reviewCount: 0, schemaVersion: 'embedding-response-v1' });
  expect(new AIRunModel({ _id: run.executionId, ...record }).validateSync()).toBeUndefined();
});

it('stores an allowlisted tenant-owned summary, excluding content and arbitrary metadata', async () => {
  await expect(saveClassificationRun({ ...run, reviewText: 'secret-text', actorUid: 'private-firebase-uid',
    rawError: 'Bearer secret-key' } as any)).resolves.toBe(true);
  const [filter, update, options] = (AIRunModel.updateOne as jest.Mock).mock.calls[0];
  expect(filter).toEqual({ _id: run.executionId, tenantId: run.tenantId });
  expect(options).toEqual({ upsert: true, runValidators: true, maxTimeMS: 500 });
  const record = update.$setOnInsert;
  expect(record).toMatchObject({ tenantId: run.tenantId, operation: 'review.classification', status: 'completed',
    attempts: 2, retries: 1, unknownUsageAttempts: 1, inputTokens: 100, outputTokens: 20, latencyMs: 1000 });
  expect(record.expiresAt.getTime() - record.completedAt.getTime()).toBe(AI_RUN_RETENTION_DAYS * 86400000);
  const serialized = JSON.stringify(record);
  for (const secret of ['secret-text', 'private-firebase-uid', 'secret-key']) expect(serialized).not.toContain(secret);
  const model = new AIRunModel({ _id: run.executionId, ...record });
  expect(model.validateSync()).toBeUndefined();
  expect(model.tenantId.toString()).toBe(run.tenantId);
  expect(() => new AIRunModel({ _id: run.executionId, ...record, reviewText: 'private' })).toThrow();
});

it.each([
  ['AI_DISABLED', 'deferred'], ['AI_QUOTA_EXCEEDED', 'deferred'], ['AI_USAGE_UNAVAILABLE', 'deferred'],
  ['AI_CAPACITY_LIMIT', 'deferred'],
  ['AI_TIME_BUDGET', 'deferred'], ['AI_INVALID_OUTPUT', 'failed'], ['AI_PROVIDER_FAILED', 'failed'],
] as const)('records %s as %s', async (code, status) => {
  await saveClassificationRun({ ...run, errorCode: code as AIErrorCode });
  expect((AIRunModel.updateOne as jest.Mock).mock.calls[0][1].$setOnInsert).toMatchObject({ status, errorCode: code });
});

it('uses insert-only upserts so repeated saves cannot overwrite a terminal run or another tenant', async () => {
  await saveClassificationRun(run);
  await saveClassificationRun(run);
  const calls = (AIRunModel.updateOne as jest.Mock).mock.calls;
  expect(calls[0]).toEqual(calls[1]);
  expect(Object.keys(calls[0][1])).toEqual(['$setOnInsert']);
  // A colliding ID with a different owner would fail the native unique _id index.
  (AIRunModel.updateOne as jest.Mock).mockRejectedValueOnce({ code: 11000, message: 'private database details' });
  await expect(saveClassificationRun({ ...run, tenantId: '507f1f77bcf86cd799439099' })).resolves.toBe(false);
  expect((AIRunModel.updateOne as jest.Mock).mock.calls[2][0].tenantId).toBe('507f1f77bcf86cd799439099');
});

it('fails safely without leaking storage errors and avoids writes near a deadline', async () => {
  (AIRunModel.updateOne as jest.Mock).mockRejectedValueOnce(new Error('mongodb://secret-credentials'));
  await expect(saveClassificationRun(run)).resolves.toBe(false);
  expect(console.warn).toHaveBeenCalledWith('ai_run_history_failed', { execution_id: run.executionId });
  await expect(saveClassificationRun({ ...run, deadlineAt: Date.now() + 500 })).resolves.toBe(false);
  expect(AIRunModel.updateOne).toHaveBeenCalledTimes(1);
  expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('secret-credentials');
});

it('cleans only expired records with bounded server execution time', async () => {
  const before = Date.now();
  await pruneAIRuns();
  const [filter, options] = (AIRunModel.deleteMany as jest.Mock).mock.calls[0];
  expect(filter.expiresAt.$lt.getTime()).toBeGreaterThanOrEqual(before);
  expect(filter.expiresAt.$lt.getTime()).toBeLessThanOrEqual(Date.now());
  expect(options).toEqual({ maxTimeMS: 5000 });
});
