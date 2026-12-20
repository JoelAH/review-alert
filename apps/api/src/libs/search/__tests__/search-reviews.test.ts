const mockUsers = jest.fn(), mockEvidence = jest.fn(), mockReviews = jest.fn(), mockAggregate = jest.fn();
const mockUsage = { updateOne: jest.fn(), findOneAndUpdate: jest.fn() };
const mockRun = jest.fn();
jest.mock('@libs/models/user', () => ({ UserModel: { findOne: mockUsers } }));
jest.mock('@libs/models/review', () => ({ ReviewModel: { find: mockReviews } }));
jest.mock('@libs/models/review-pipeline', () => ({ AIEvidenceModel: { find: mockEvidence, collection: { aggregate: mockAggregate } } }));
jest.mock('@libs/models/ai-usage', () => ({ AIUsageModel: mockUsage }));
jest.mock('@libs/models/ai-run', () => ({ AIRunModel: { updateOne: mockRun } }));
const { searchReviews } = require('../search-reviews');
const { embedSearchQuery, prepareSearchQuery } = require('../query-embedding');
const { reviewHash, embeddingInput } = require('../../ingestion/identity');
const tenant = '507f1f77bcf86cd799439011', app = '507f1f77bcf86cd799439012', reviewId = '507f1f77bcf86cd799439013';
const evidenceId = 'b'.repeat(64);
const queryResult = (data: any) => ({ select: () => ({ lean: async () => data }) });
const source = { _id: reviewId, user: tenant, appId: app, comment: 'Login freezes.', date: new Date(), rating: 1 };
const evidence = { _id: evidenceId, tenantId: tenant, appId: app, sourceId: reviewId,
  sourceContentHash: reviewHash(source.comment), inputHash: embeddingInput(source.comment).inputHash };
let buckets: Map<string, any>, original: NodeJS.ProcessEnv, serial = 0, question: string;
const request = () => ({ query: question, appIds: [app] });
const search = (input: unknown = request(), uid = 'firebase-owner', deadline = Date.now() + 60000) => searchReviews(uid, input, deadline);
function at(doc: any, path: string) { return path.split('.').reduce((v, k) => v?.[k], doc); }
function matches(doc: any, filter: any) {
  return Object.entries(filter).every(([key, condition]: [string, any]) => {
    const value = at(doc, key);
    if (condition && typeof condition === 'object') {
      if ('$lte' in condition) return value <= condition.$lte;
      if ('$lt' in condition) return value < condition.$lt;
      if ('$exists' in condition) return (value !== undefined) === condition.$exists;
    }
    return value === condition;
  });
}
function apply(doc: any, update: any) {
  for (const [key, amount] of Object.entries(update.$inc || {})) doc[key] = (doc[key] || 0) + Number(amount);
  for (const [key, value] of Object.entries(update.$set || {})) {
    const keys = key.split('.'), last = keys.pop()!;
    keys.reduce((v, k) => v[k] ||= {}, doc)[last] = value;
  }
}
beforeEach(() => {
  original = { ...process.env }; question = `Login freezes? case ${++serial}`; buckets = new Map();
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'true'; process.env.AI_OWNER_UIDS = 'firebase-owner,second-owner';
  process.env.AI_MONTHLY_REQUEST_LIMIT = '1000'; process.env.AI_MONTHLY_GLOBAL_USD_LIMIT = '';
  mockUsers.mockReset().mockImplementation(() => queryResult({ _id: tenant, apps: [{ _id: app }] }));
  mockEvidence.mockReset().mockImplementation(() => queryResult([evidence]));
  mockReviews.mockReset().mockImplementation(() => queryResult([source]));
  mockAggregate.mockReset().mockReturnValue({ toArray: async () => [{ _id: evidenceId, score: 0.9 }] });
  mockRun.mockReset().mockResolvedValue({});
  mockUsage.updateOne.mockReset().mockImplementation(async (filter: any, update: any) => {
    if (update.$setOnInsert && !buckets.has(filter._id)) buckets.set(filter._id, { _id: filter._id, ...structuredClone(update.$setOnInsert) });
    const doc = buckets.get(filter._id);
    if (doc && matches(doc, filter)) apply(doc, update);
    return {};
  });
  // Atomic conditional updates emulated at the DB boundary; not a real MongoDB test.
  mockUsage.findOneAndUpdate.mockReset().mockImplementation(async (filter: any, update: any) => {
    const doc = buckets.get(filter._id);
    if (!doc || !matches(doc, filter)) return null;
    apply(doc, update); return doc;
  });
  (global.fetch as jest.Mock).mockImplementation(async () => new Response(JSON.stringify({
    data: [{ index: 0, embedding: Array(512).fill(0.01) }], usage: { total_tokens: 8 },
  }), { status: 200 }));
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { process.env = original; });

it('runs real validation, redaction, budgeting, embedding adapter, observation, and scoped retrieval with fake network/DB boundaries', async () => {
  question += ' email person@example.com Bearer abc.secret';
  const result = await search();
  expect(result).toMatchObject({ mode: 'semantic', complete: false, embeddingCacheHit: false,
    reviews: [{ reviewId, text: source.comment }] });
  expect(mockUsers.mock.invocationCallOrder[0]).toBeLessThan((global.fetch as jest.Mock).mock.invocationCallOrder[0]);
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/embeddings');
  expect(JSON.parse(init.body)).toMatchObject({ model: 'text-embedding-3-small', dimensions: 512,
    input: [embeddingInput(question).text] });
  expect(init.body).not.toContain('person@example.com'); expect(init.body).not.toContain('abc.secret');
  expect(buckets.get(`tenant:${tenant}:${new Date().toISOString().slice(0, 7)}`)).toMatchObject({ tokens: 8, requests: 1 });
  expect(mockRun.mock.calls[0][1].$setOnInsert).toMatchObject({ operation: 'search.embedding', reviewCount: 0, attempts: 1, inputTokens: 8 });
  const telemetry = JSON.stringify([mockRun.mock.calls, (console.info as jest.Mock).mock.calls]);
  for (const secret of [question, 'person@example.com', 'abc.secret', source.comment]) expect(telemetry).not.toContain(secret);
});

it.each([
  { tenantId: tenant }, { uid: 'attacker' }, { queryVector: Array(512).fill(0.1) }, { profileId: 'foreign' },
  { query: ' ' }, { query: 'x'.repeat(1001) }, { query: '😀'.repeat(510) },
  { filters: { rating: { $ne: 0 } } },
])('rejects invalid/body-controlled scope before any paid or DB work: %j', async override => {
  await expect(search({ ...request(), ...override })).rejects.toMatchObject({ statusCode: 400 });
  expect(global.fetch).not.toHaveBeenCalled(); expect(mockUsers).not.toHaveBeenCalled();
});
it('rejects foreign apps before quota mutation or paid work', async () => {
  await expect(search({ ...request(), appIds: [app, '507f1f77bcf86cd799439099'] })).rejects.toMatchObject({ statusCode: 403 });
  expect(mockUsage.updateOne).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
});
it('requires rollout/allowlist/provider configuration but does not require ingestion flags', async () => {
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'false';
  await expect(search()).rejects.toMatchObject({ statusCode: 503 });
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'true';
  await expect(search(request(), 'foreign-user')).rejects.toMatchObject({ statusCode: 503 });
  delete process.env.OPENAI_API_KEY;
  await expect(search()).rejects.toMatchObject({ code: 'AI_CONFIGURATION' });
  expect(global.fetch).not.toHaveBeenCalled();
});
it('reuses a warm query vector but repeats authorization, quota admission, and live retrieval', async () => {
  expect((await search()).embeddingCacheHit).toBe(false);
  expect((await search()).embeddingCacheHit).toBe(true);
  expect(global.fetch).toHaveBeenCalledTimes(1); expect(mockAggregate).toHaveBeenCalledTimes(2);
  const ledger = buckets.get(`tenant:${tenant}:${new Date().toISOString().slice(0, 7)}`);
  expect(ledger).toMatchObject({ tokens: 8, requests: 2 });
  mockUsers.mockImplementation(() => queryResult({ _id: tenant, apps: [] }));
  await expect(search()).rejects.toMatchObject({ statusCode: 403 });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
it('never caches result text: a deleted review disappears even on an embedding cache hit', async () => {
  await search(); mockReviews.mockImplementation(() => queryResult([]));
  expect(await search()).toMatchObject({ reviews: [], embeddingCacheHit: true });
});
it('isolates cache entries by authenticated actor and expires them after five minutes', async () => {
  await search();
  expect((await search(request(), 'second-owner')).embeddingCacheHit).toBe(false);
  const now = Date.now(); jest.spyOn(Date, 'now').mockReturnValue(now + 300001);
  expect((await search()).embeddingCacheHit).toBe(false);
  expect(global.fetch).toHaveBeenCalledTimes(3);
});
it('limits ten searches per tenant per minute including cache hits', async () => {
  for (let i = 0; i < 10; i++) await search();
  await expect(search()).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
  expect(global.fetch).toHaveBeenCalledTimes(1); expect(mockAggregate).toHaveBeenCalledTimes(10);
});
it('shares the tenant minute cap across review and document query embeddings', async () => {
  for (let i = 0; i < 10; i++) await search();
  await expect(embedSearchQuery({ tenantId: tenant, actorUid: 'firebase-owner', appIds: [app], deadlineAt: Date.now() + 60000 },
    prepareSearchQuery(question), 'documents')).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
it('separates warm query-cache namespaces for reviews and documents', async () => {
  await search();
  const context = { tenantId: tenant, actorUid: 'firebase-owner', appIds: [app], deadlineAt: Date.now() + 60000 };
  expect((await embedSearchQuery(context, prepareSearchQuery(question), 'documents')).embeddingCacheHit).toBe(false);
  expect((await embedSearchQuery(context, prepareSearchQuery(question), 'documents')).embeddingCacheHit).toBe(true);
  expect(global.fetch).toHaveBeenCalledTimes(2);
});
it('enforces the monthly request cap on cache hits', async () => {
  process.env.AI_MONTHLY_REQUEST_LIMIT = '1';
  await search(); await expect(search()).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
  expect(global.fetch).toHaveBeenCalledTimes(1); expect(mockAggregate).toHaveBeenCalledTimes(1);
});
it('fails closed on exhausted token budgets before calling OpenAI', async () => {
  process.env.AI_MONTHLY_TENANT_TOKEN_LIMIT = '1';
  await expect(search()).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
  expect(global.fetch).not.toHaveBeenCalled();
});
it('rejects a bad server score policy before spending model tokens or admitting usage', async () => {
  process.env.AI_SEARCH_MIN_SCORE = 'invalid';
  await expect(search()).rejects.toMatchObject({ code: 'AI_CONFIGURATION' });
  expect(global.fetch).not.toHaveBeenCalled(); expect(mockUsage.updateOne).not.toHaveBeenCalled();
});
it('does not retry or refund uncertain provider usage', async () => {
  (global.fetch as jest.Mock).mockRejectedValue(new Error('private credentials and upstream failure'));
  await expect(search()).rejects.toMatchObject({ code: 'AI_PROVIDER_FAILED' });
  expect(global.fetch).toHaveBeenCalledTimes(1); expect(mockAggregate).not.toHaveBeenCalled();
  const ledger = buckets.get(`tenant:${tenant}:${new Date().toISOString().slice(0, 7)}`);
  expect(ledger.tokens).toBe(embeddingInput(question).tokenBound);
  expect(Object.values(ledger.reservations)[0]).toMatchObject({ state: 'uncertain' });
});
it('rejects malformed provider output and retains conservative usage', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('{"data":[],"usage":{"total_tokens":8}}', { status: 200 }));
  await expect(search()).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' });
  expect(mockAggregate).not.toHaveBeenCalled();
});
it('refunds reserved tokens when the deadline prevents starting the provider call', async () => {
  await expect(search(request(), 'firebase-owner', Date.now() + 10000)).rejects.toMatchObject({ code: 'AI_TIME_BUDGET' });
  expect(global.fetch).not.toHaveBeenCalled();
  expect(buckets.get(`tenant:${tenant}:${new Date().toISOString().slice(0, 7)}`)).toMatchObject({ tokens: 0, requests: 1 });
});
it('fails closed when the shared rate ledger is unavailable', async () => {
  mockUsage.updateOne.mockRejectedValue(new Error('private DB details'));
  await expect(search()).rejects.toMatchObject({ code: 'AI_USAGE_UNAVAILABLE' });
  expect(global.fetch).not.toHaveBeenCalled();
});
it('does not refund a successful embedding when Atlas retrieval fails', async () => {
  mockAggregate.mockReturnValue({ toArray: async () => { throw new Error('private Atlas details'); } });
  await expect(search()).rejects.toMatchObject({ statusCode: 503, message: 'Semantic search is unavailable' });
  expect(buckets.get(`tenant:${tenant}:${new Date().toISOString().slice(0, 7)}`)).toMatchObject({ tokens: 8 });
});
export {};
