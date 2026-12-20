const mockUsers = jest.fn(), mockEvidence = jest.fn(), mockReviews = jest.fn(), mockAggregate = jest.fn();
jest.mock('@libs/models/user', () => ({ UserModel: { findOne: mockUsers } }));
jest.mock('@libs/models/review', () => ({ ReviewModel: { find: mockReviews } }));
jest.mock('@libs/models/review-pipeline', () => ({ AIEvidenceModel: { find: mockEvidence, collection: { aggregate: mockAggregate } } }));
const { retrieveReviews } = require('../retrieve-reviews');
const { PROFILE_ID, embeddingInput, reviewHash } = require('../../ingestion/identity');
const { Types } = require('mongoose');
const tenant = '507f1f77bcf86cd799439011', app = '507f1f77bcf86cd799439012', reviewId = '507f1f77bcf86cd799439013';
const evidenceId = 'a'.repeat(64);
const vector = Array(512).fill(0.01);
const request = () => ({ appIds: [app], queryVector: vector, profileId: PROFILE_ID });
const query = (value: any) => ({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(value) }) });
const owner = () => ({ _id: new Types.ObjectId(tenant), apps: [{ _id: new Types.ObjectId(app) }] });
const review = () => ({ _id: new Types.ObjectId(reviewId), user: new Types.ObjectId(tenant), appId: new Types.ObjectId(app),
  comment: 'Login freezes after updating.', rating: 1, quest: 'BUG', date: new Date('2026-11-10T10:00:00Z'),
  appVersion: '2.4', sourceStore: 'GooglePlay', sourceReviewId: 'platform-review-id',
  sourceUrl: 'https://play.google.com/store/apps/details?id=test.app&reviewId=platform-review-id' });
const evidence = (source = review()) => ({ _id: evidenceId, tenantId: new Types.ObjectId(tenant), appId: source.appId,
  sourceId: source._id, sourceContentHash: reviewHash(source.comment), inputHash: embeddingInput(source.comment).inputHash });

beforeEach(() => {
  delete process.env.AI_SEARCH_MIN_SCORE;
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'true';
  process.env.AI_OWNER_UIDS = 'firebase-owner';
  mockUsers.mockReset().mockImplementation(() => query(owner()));
  mockEvidence.mockReset().mockImplementation(() => query([evidence()]));
  mockReviews.mockReset().mockImplementation(() => query([review()]));
  mockAggregate.mockReset().mockReturnValue({ toArray: jest.fn().mockResolvedValue([{ _id: evidenceId, score: 0.9, text: 'Never trust indexed content as the source.' }]) });
});

it('drops weak indexed hits before loading live evidence or source text', async () => {
  mockAggregate.mockReturnValue({ toArray: async () => [{ _id: evidenceId, score: 0.68 }] });
  expect(await retrieveReviews('firebase-owner', request())).toEqual([]);
  expect(mockEvidence).not.toHaveBeenCalled(); expect(mockReviews).not.toHaveBeenCalled();
});
it('accepts the inclusive score boundary and preserves ownership/source validation', async () => {
  mockAggregate.mockReturnValue({ toArray: async () => [{ _id: evidenceId, score: 0.69 }] });
  expect(await retrieveReviews('firebase-owner', request())).toHaveLength(1);
  expect(mockUsers).toHaveBeenCalledTimes(2); expect(mockEvidence).toHaveBeenCalled();
});
it('reads the server cutoff per call and allows an explicit zero-score rollback', async () => {
  mockAggregate.mockReturnValue({ toArray: async () => [{ _id: evidenceId, score: 0.75 }] });
  process.env.AI_SEARCH_MIN_SCORE = '0.8';
  expect(await retrieveReviews('firebase-owner', request())).toEqual([]);
  process.env.AI_SEARCH_MIN_SCORE = '0';
  expect(await retrieveReviews('firebase-owner', request())).toHaveLength(1);
});
it('fails closed on bad server settings and rejects caller-controlled cutoffs', async () => {
  process.env.AI_SEARCH_MIN_SCORE = 'not-a-number';
  await expect(retrieveReviews('firebase-owner', request())).rejects.toMatchObject({ statusCode: 503 });
  expect(mockUsers).not.toHaveBeenCalled();
  delete process.env.AI_SEARCH_MIN_SCORE;
  await expect(retrieveReviews('firebase-owner', { ...request(), minScore: 0 })).rejects.toMatchObject({ statusCode: 400 });
});

it('prefilters within authorized apps, reads current sources, and returns original evidence without vectors or PII metadata', async () => {
  const results = await retrieveReviews('firebase-owner', request());
  expect(results).toEqual([{ reviewId, appId: app, text: review().comment, score: 0.9, rating: 1, category: 'BUG',
    date: '2026-11-10T10:00:00.000Z', appVersion: '2.4', source: { store: 'GooglePlay', reviewId: 'platform-review-id', url: review().sourceUrl } }]);
  const [pipeline, options] = mockAggregate.mock.calls[0];
  const search = pipeline[0].$vectorSearch;
  expect(search).toMatchObject({ path: 'vector', index: 'review_evidence_vector_v1', numCandidates: 100, limit: 30,
    filter: { sourceType: 'review', profileId: PROFILE_ID, status: 'ready' } });
  expect(String(search.filter.tenantId)).toBe(tenant);
  expect(search.filter.appId.$in.map(String)).toEqual([app]);
  expect(pipeline[1]).toEqual({ $project: { _id: 1, score: { $meta: 'vectorSearchScore' } } });
  expect(options).toEqual({ maxTimeMS: 3000 });
  expect(mockEvidence.mock.calls[0][0]).toMatchObject({ status: 'ready', profileId: PROFILE_ID, dimensions: 512, sourceType: 'review' });
  expect(String(mockReviews.mock.calls[0][0].user)).toBe(tenant);
  expect(mockUsers).toHaveBeenCalledTimes(2);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(JSON.stringify(results)).not.toContain('queryVector');
});

it.each([
  { queryVector: Array(384).fill(0.01) }, { queryVector: Array(512).fill(0) }, { queryVector: [...vector.slice(1), NaN] },
  { profileId: 'a-different-model-profile' }, { appIds: [app, app.toUpperCase()] }, { tenantId: '507f1f77bcf86cd799439099' },
  { filters: { rating: { $gte: 1 } } }, { filters: { dateFrom: '2026-11-11T00:00:00Z', dateTo: '2026-11-10T00:00:00Z' } },
])('rejects invalid input or scope override before database access: %j', async overrides => {
  await expect(retrieveReviews('firebase-owner', { ...request(), ...overrides })).rejects.toMatchObject({ statusCode: 400 });
  expect(mockUsers).not.toHaveBeenCalled(); expect(mockAggregate).not.toHaveBeenCalled();
});

it('rejects a mixed owned/foreign app request without searching either app', async () => {
  await expect(retrieveReviews('firebase-owner', { ...request(), appIds: [app, '507f1f77bcf86cd799439099'] })).rejects.toMatchObject({ statusCode: 403 });
  expect(mockAggregate).not.toHaveBeenCalled();
});
it('requires the rollout flag and owner allowlist without requiring a model call', async () => {
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'false';
  await expect(retrieveReviews('firebase-owner', request())).rejects.toMatchObject({ statusCode: 503 });
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'true';
  await expect(retrieveReviews('another-user', request())).rejects.toMatchObject({ statusCode: 503 });
  expect(mockUsers).not.toHaveBeenCalled();
});
it('returns no evidence for a missing authenticated account', async () => {
  mockUsers.mockImplementation(() => query(null));
  await expect(retrieveReviews('firebase-owner', request())).rejects.toMatchObject({ statusCode: 403 });
  expect(mockAggregate).not.toHaveBeenCalled();
});

it('does not resurrect a deleted/stale evidence row from the Search index', async () => {
  mockEvidence.mockImplementation(() => query([]));
  expect(await retrieveReviews('firebase-owner', request())).toEqual([]);
  expect(mockReviews).not.toHaveBeenCalled();
});
it('does not return a deleted original review', async () => {
  mockReviews.mockImplementation(() => query([]));
  expect(await retrieveReviews('firebase-owner', request())).toEqual([]);
});
it('recomputes current text hashes rather than trusting stored or indexed hashes', async () => {
  mockReviews.mockImplementation(() => query([{ ...review(), comment: 'This has since been edited.', contentHash: reviewHash(review().comment) }]));
  expect(await retrieveReviews('firebase-owner', request())).toEqual([]);
});
it('rejects an incompatible embedding-input hash even when the canonical hash matches', async () => {
  mockEvidence.mockImplementation(() => query([{ ...evidence(), inputHash: 'wrong-input-hash' }]));
  expect(await retrieveReviews('firebase-owner', request())).toEqual([]);
});
it.each(['tenant', 'app', 'review-owner'])('rejects a forged %s association during source validation', async kind => {
  if (kind === 'tenant') mockEvidence.mockImplementation(() => query([{ ...evidence(), tenantId: new Types.ObjectId() }]));
  if (kind === 'app') mockEvidence.mockImplementation(() => query([{ ...evidence(), appId: new Types.ObjectId() }]));
  if (kind === 'review-owner') mockReviews.mockImplementation(() => query([{ ...review(), user: new Types.ObjectId() }]));
  expect(await retrieveReviews('firebase-owner', request())).toEqual([]);
});
it('rechecks app access immediately before returning results', async () => {
  mockUsers.mockImplementationOnce(() => query(owner())).mockImplementationOnce(() => query({ ...owner(), apps: [] }));
  await expect(retrieveReviews('firebase-owner', request())).rejects.toMatchObject({ statusCode: 403 });
});

it('puts validated metadata filters into vector search and rechecks them on the original review', async () => {
  const filters = { rating: 1, category: 'BUG', appVersion: '2.4', dateFrom: '2026-11-01T00:00:00Z', dateTo: '2026-11-30T00:00:00Z' };
  expect(await retrieveReviews('firebase-owner', { ...request(), filters })).toHaveLength(1);
  expect(mockAggregate.mock.calls[0][0][0].$vectorSearch.filter).toMatchObject({ rating: 1, category: 'BUG', appVersion: '2.4',
    reviewDate: { $gte: new Date(filters.dateFrom), $lte: new Date(filters.dateTo) } });
  mockReviews.mockImplementation(() => query([{ ...review(), rating: 5 }]));
  expect(await retrieveReviews('firebase-owner', { ...request(), filters })).toEqual([]);
});
it('deduplicates canonical reviews and caps the final set at six', async () => {
  const sources = Array.from({ length: 8 }, () => ({ ...review(), _id: new Types.ObjectId() }));
  const rows = sources.map((source, i) => ({ ...evidence(source), _id: String(i + 1).padStart(64, '0') }));
  rows.push({ ...rows[0], _id: 'f'.repeat(64) });
  mockAggregate.mockReturnValue({ toArray: jest.fn().mockResolvedValue(rows.map((row, i) => ({ _id: row._id, score: 1 - i * 0.01 }))) });
  mockEvidence.mockImplementation(() => query(rows)); mockReviews.mockImplementation(() => query(sources));
  const results = await retrieveReviews('firebase-owner', request());
  expect(results).toHaveLength(6); expect(new Set(results.map(r => r.reviewId)).size).toBe(6);
});
it('omits an unsafe source URL but retains the authorized review citation', async () => {
  mockReviews.mockImplementation(() => query([{ ...review(), sourceUrl: 'javascript:alert(1)' }]));
  const results = await retrieveReviews('firebase-owner', request());
  expect(results[0].reviewId).toBe(reviewId); expect(results[0].source.url).toBeUndefined();
});
it('returns a safe unavailable error rather than leaking a driver error or using unscoped fallback', async () => {
  mockAggregate.mockReturnValue({ toArray: jest.fn().mockRejectedValue(new Error('mongodb://secret-credentials private-review')) });
  await expect(retrieveReviews('firebase-owner', request())).rejects.toMatchObject({ statusCode: 503, message: 'Semantic search is unavailable' });
  expect(mockReviews).not.toHaveBeenCalled();
});
export {};
