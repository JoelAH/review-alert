const mockModel = { updateOne: jest.fn(), findOneAndUpdate: jest.fn(), deleteMany: jest.fn() };
jest.mock('@libs/models/ai-usage', () => ({ AIUsageModel: mockModel }));
const { reserveUsage, settleUsage, pruneUsage } = require('../usage');
const { classificationConfig } = require('../config');
const context = { tenantId: '507f1f77bcf86cd799439011', actorUid: 'firebase-owner', appIds: ['507f1f77bcf86cd799439012'] };
let documents: Map<string, any>;

function valueAt(document: any, path: string) { return path.split('.').reduce((value, key) => value?.[key], document); }
function setAt(document: any, path: string, value: unknown) {
  const parts = path.split('.'); const last = parts.pop()!;
  const parent = parts.reduce((value, key) => value[key] ||= {}, document);
  parent[last] = value;
}
function matches(document: any, filter: any) {
  return Object.entries(filter).every(([key, condition]: [string, any]) => {
    const actual = valueAt(document, key);
    if (condition && typeof condition === 'object') {
      if ('$lte' in condition) return actual <= condition.$lte;
      if ('$lt' in condition) return actual < condition.$lt;
      if ('$exists' in condition) return (actual !== undefined) === condition.$exists;
    }
    return actual === condition;
  });
}
function apply(document: any, update: any) {
  for (const [key, amount] of Object.entries(update.$inc || {})) document[key] = (document[key] || 0) + Number(amount);
  for (const [key, value] of Object.entries(update.$set || {})) setAt(document, key, value);
}

beforeEach(() => {
  documents = new Map();
  mockModel.updateOne.mockReset().mockImplementation(async (filter: any, update: any) => {
    let document = documents.get(filter._id);
    if (update.$setOnInsert && !document) { document = { _id: filter._id, ...structuredClone(update.$setOnInsert) }; documents.set(filter._id, document); }
    if (document && matches(document, filter)) apply(document, update);
    return { acknowledged: true };
  });
  // Synchronous conditional mutation emulates interleaving at the repository boundary;
  // this is not a substitute for an Atlas integration/concurrency test.
  mockModel.findOneAndUpdate.mockReset().mockImplementation(async (filter: any, update: any) => {
    const document = documents.get(filter._id);
    if (!document || !matches(document, filter)) return null;
    apply(document, update); return document;
  });
});

it('shares one monthly indexing allowance across concurrent apps and refunds unused estimates', async () => {
  const config = { ...classificationConfig('firebase-owner'), pricing: 'embedding', indexTokenLimit: 100 };
  const usage = { inputTokens: 70, outputTokens: 0 };
  const results = await Promise.allSettled([context, { ...context, appIds: ['b'.repeat(24)] }]
    .map(actor => reserveUsage(actor, config, usage)));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  const accepted = results.find(r => r.status === 'fulfilled') as PromiseFulfilledResult<any>;
  await settleUsage(accepted.value, { inputTokens: 30, outputTokens: 0 });
  await reserveUsage(context, config, usage);
  const index = [...documents.values()].find(doc => doc._id.startsWith('review-index:'));
  expect(index.tokens).toBe(100);
  await expect(reserveUsage(context, config, usage)).rejects.toThrow('AI_QUOTA_EXCEEDED');
});

it('admits only the allowed number of interleaved reservations across all scopes', async () => {
  const config = { ...classificationConfig('firebase-owner'), limits: { global: 400, tenant: 400, user: 400 } };
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => reserveUsage(context, config, { inputTokens: 100, outputTokens: 100 })));
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(2);
  expect([...documents.values()].map(document => document.tokens)).toEqual([400, 400, 400]);
});

it('refunds earlier scopes on a tenant denial and bounds cancelled-reservation metadata', async () => {
  const config = { ...classificationConfig('firebase-owner'), limits: { global: 1000, tenant: 1, user: 1000 }, maxRequests: 2 };
  for (let i = 0; i < 4; i++) await expect(reserveUsage(context, config, { inputTokens: 10, outputTokens: 10 })).rejects.toThrow('AI_QUOTA_EXCEEDED');
  const global = [...documents.values()].find(document => document._id.startsWith('global:'));
  expect(global.tokens).toBe(0);
  expect(global.requests).toBe(2);
  expect(Object.keys(global.reservations)).toHaveLength(2);
});

it('settles reported usage once, even when settlement is replayed', async () => {
  const reservation = await reserveUsage(context, classificationConfig('firebase-owner'), { inputTokens: 100, outputTokens: 100 });
  await settleUsage(reservation, { inputTokens: 10, outputTokens: 5 });
  await settleUsage(reservation, { inputTokens: 10, outputTokens: 5 });
  for (const document of documents.values()) {
    expect(document.tokens).toBe(15);
    expect(document.requests).toBe(1);
    expect(document.estimatedCostMicroUsd).toBe(4);
  }
});

it('retains the entire reservation for unknown usage and ignores a later duplicate refund', async () => {
  const reservation = await reserveUsage(context, classificationConfig('firebase-owner'), { inputTokens: 100, outputTokens: 100 });
  await settleUsage(reservation);
  await settleUsage(reservation, { inputTokens: 0, outputTokens: 0 });
  expect([...documents.values()].every(document => document.tokens === 200)).toBe(true);
});

it('blocks the optional global cost ceiling independently of token capacity', async () => {
  const config = { ...classificationConfig('firebase-owner'), globalCostLimit: 1 };
  await expect(reserveUsage(context, config, { inputTokens: 100, outputTokens: 100 })).rejects.toThrow('AI_QUOTA_EXCEEDED');
});

it('fails closed when usage storage is unavailable', async () => {
  mockModel.updateOne.mockRejectedValue(new Error('private database details'));
  await expect(reserveUsage(context, classificationConfig('firebase-owner'), { inputTokens: 10, outputTokens: 10 })).rejects.toThrow('AI_USAGE_UNAVAILABLE');
});

it('prunes only expired buckets using the existing scheduler', async () => {
  await pruneUsage();
  expect(mockModel.deleteMany).toHaveBeenCalledWith({ expiresAt: { $lt: expect.any(Date) } });
});

it('shares the monthly ledger with embeddings but settles using embedding pricing', async () => {
  const config = { ...classificationConfig('firebase-owner'), model: 'text-embedding-3-small', pricing: 'embedding' };
  const reservation = await reserveUsage(context, config, { inputTokens: 1000, outputTokens: 0 });
  expect(reservation.cost).toBe(20); // Micro-USD: $0.02 per million input tokens.
  await settleUsage(reservation, { inputTokens: 500, outputTokens: 0 });
  await settleUsage(reservation, { inputTokens: 500, outputTokens: 0 });
  for (const document of documents.values()) {
    expect(document.tokens).toBe(500);
    expect(document.estimatedCostMicroUsd).toBe(10);
  }
});

it('uses the same tenant budget for upper/lowercase forms of one Mongo ObjectId', async () => {
  const config = { ...classificationConfig('firebase-owner'), limits: { global: 1000, tenant: 100, user: 1000 } };
  await reserveUsage({ ...context, tenantId: context.tenantId.toUpperCase() }, config, { inputTokens: 100, outputTokens: 0 });
  await expect(reserveUsage(context, config, { inputTokens: 100, outputTokens: 0 })).rejects.toThrow('AI_QUOTA_EXCEEDED');
});

export {};

it('shares the free classification request cap across apps and rejects mismatched scopes', async () => {
  const config = { ...classificationConfig('firebase-owner'), globalCostLimit: 10000 };
  const charge = (appId: string) => reserveUsage({ ...context, appIds: [appId] }, { ...config,
    classificationPlan: { tenantId: context.tenantId, uid: context.actorUid, appId, tokens: 18000, requests: 1 } },
    { inputTokens: 7000, outputTokens: 500 });
  const results = await Promise.allSettled([charge(context.appIds[0]), charge('a'.repeat(24))]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(documents.get('global:' + new Date().toISOString().slice(0,7)).requests).toBe(1);
  await expect(reserveUsage(context, { ...config, classificationPlan: {
    tenantId: context.tenantId, uid: context.actorUid, appId: 'c'.repeat(24), tokens: 18000, requests: 1 }
  }, { inputTokens: 200, outputTokens: 100 })).rejects.toThrow('AI_DISABLED');
});
