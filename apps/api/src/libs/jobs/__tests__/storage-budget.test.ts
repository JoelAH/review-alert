import mongoose from 'mongoose';
import { ensureStorageBudget } from '../storage-budget';
const command = jest.fn();
let originalDb: typeof mongoose.connection.db;
let originalLimit: string | undefined;
beforeEach(() => {
  originalDb = mongoose.connection.db;
  originalLimit = process.env.AI_EMBEDDING_MAX_DB_BYTES;
  (mongoose.connection as any).db = { command };
  command.mockReset().mockResolvedValue({ dataSize: 100000, indexSize: 10000 });
  process.env.AI_EMBEDDING_MAX_DB_BYTES = '1000000';
});
afterEach(() => {
  (mongoose.connection as any).db = originalDb;
  if (originalLimit === undefined) delete process.env.AI_EMBEDDING_MAX_DB_BYTES;
  else process.env.AI_EMBEDDING_MAX_DB_BYTES = originalLimit;
});
it('uses actual logical data plus index size and explicit operator allocation', async () => {
  await expect(ensureStorageBudget(0.8, 1)).resolves.toBeUndefined();
  expect(command).toHaveBeenCalledWith({ dbStats: 1, scale: 1 });
});
it('pauses backfill at 70% and vector writes at 80%, including incoming-row headroom', async () => {
  command.mockResolvedValue({ dataSize: 650000, indexSize: 50000 });
  await expect(ensureStorageBudget(0.7)).rejects.toThrow('AI_CAPACITY_LIMIT');
  await expect(ensureStorageBudget(0.8)).resolves.toBeUndefined();
  await expect(ensureStorageBudget(0.8, 7)).rejects.toThrow('AI_CAPACITY_LIMIT');
});
it('requires an explicit allocation and fails closed if storage stats are unavailable', async () => {
  delete process.env.AI_EMBEDDING_MAX_DB_BYTES;
  await expect(ensureStorageBudget(0.8)).rejects.toThrow('AI_CONFIGURATION');
  expect(command).not.toHaveBeenCalled();
  process.env.AI_EMBEDDING_MAX_DB_BYTES = '1000000';
  command.mockRejectedValue(new Error('secret connection details'));
  await expect(ensureStorageBudget(0.8)).rejects.toThrow('AI_USAGE_UNAVAILABLE');
});
