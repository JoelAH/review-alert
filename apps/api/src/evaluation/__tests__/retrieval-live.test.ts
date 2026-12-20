import mongoose from 'mongoose';
import { liveArguments, assertEvaluationDatabase, fixtureDocuments, prepare, main, vectorsFor } from '../retrieval-live';
import { retrievalCorpus, seedReviewId } from '../retrieval-dataset';
import { retrievalDatasetHash } from '../retrieval-score';
import { PROFILE_ID, embeddingInput } from '../../libs/ingestion/identity';
import { REVIEW_VECTOR_INDEX, reviewVectorIndexDefinition } from '../../libs/search/vector-index';

it.each(['appalert', 'production', 'admin', '', 'appalert_test2'])('rejects an unapproved database: %s', database => {
  expect(() => liveArguments(['--prepare', '--database', database, '--max-input-tokens', '10000'])).toThrow();
  expect(() => assertEvaluationDatabase({ databaseName: database })).toThrow();
});
it.each([
  [], ['--prepare'], ['--prepare', '--database', 'appalert_test'],
  ['--run', '--database', 'appalert_test', '--max-input-tokens', '10000'],
  ['--prepare', '--database', 'appalert_test', '--max-input-tokens', '20001'],
  ['--drop', '--database', 'appalert_test'],
])('requires explicit mode, database, bounded paid budget and run output: %j', (...args: string[]) => {
  expect(() => liveArguments(args)).toThrow();
});
it('accepts a read-only check without a paid budget', () => {
  expect(liveArguments(['--check', '--database', 'appalert_test']).mode).toBe('--check');
});
it('accepts a zero-inference cached-only run, refusing paid-mode arguments', () => {
  expect(liveArguments(['--run', '--cached-only', '--database', 'appalert_test', '--out', 'new.json'])).toMatchObject({ cachedOnly: true, maxTokens: 0 });
  expect(() => liveArguments(['--prepare', '--cached-only', '--database', 'appalert_test'])).toThrow();
  expect(() => liveArguments(['--run', '--cached-only', '--database', 'appalert_test', '--out', 'new.json', '--max-input-tokens', '100'])).toThrow();
});
it('a missing cached vector cannot fall back to a provider call in cached-only mode', async () => {
  const budget = { remaining: 20000 };
  const db = { databaseName: 'appalert_test', collection: () => ({ find: () => ({ toArray: async () => [] }) }) };
  await expect(vectorsFor(db as any, ['A new uncached question'], budget, true)).rejects.toThrow('CACHED_VECTOR_REQUIRED');
  expect(budget.remaining).toBe(20000); expect(global.fetch).not.toHaveBeenCalled();
});
it('never falls back to the production DB_URI', async () => {
  const original = { ...process.env };
  delete process.env.AI_RETRIEVAL_EVAL_ENABLED; delete process.env.AI_RETRIEVAL_EVAL_DB_URI;
  const connect = jest.spyOn(mongoose, 'connect');
  try {
    await expect(main(['--check', '--database', 'appalert_test'])).rejects.toThrow('EXPLICIT_EVALUATION_CONNECTION_REQUIRED');
    expect(connect).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
  } finally { connect.mockRestore(); process.env = original; }
});
it('creates synthetic owners/sources with an edited source and an absent deleted source', () => {
  const fixture = fixtureDocuments();
  expect(fixture.users).toHaveLength(2); expect(fixture.reviews).toHaveLength(18);
  expect(fixture.reviews.some(r => String(r._id) === seedReviewId(19))).toBe(false);
  expect(fixture.reviews.find(r => String(r._id) === seedReviewId(18))!.comment).not.toBe(retrievalCorpus[17].text);
  expect([...fixture.users, ...fixture.reviews].every(r => r.retrievalFixture === retrievalDatasetHash)).toBe(true);
});
it('refuses unrelated test documents before any model call or insert', async () => {
  const update = jest.fn();
  const db = { databaseName: 'appalert_test', collection: () => ({ countDocuments: async () => 1, updateOne: update }) };
  await expect(prepare(db as any, 10000)).rejects.toThrow('UNRELATED_TEST_DATA_PRESENT');
  expect(update).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
});
it('reuses cached embeddings, inserts fixtures idempotently, and creates exactly the expected index', async () => {
  const collections: Record<string, any> = {};
  const cache = retrievalCorpus.map(r => ({ _id: embeddingInput(r.text).inputHash, vector: Array(512).fill(0.01),
    profileId: PROFILE_ID, retrievalFixture: retrievalDatasetHash }));
  const db = { databaseName: 'appalert_test', collection: (name: string) => collections[name] ||= {
    countDocuments: jest.fn().mockResolvedValue(0), updateOne: jest.fn().mockResolvedValue({}),
    find: () => ({ toArray: async () => cache }),
    listSearchIndexes: () => ({ toArray: async () => [] }), createSearchIndex: jest.fn().mockResolvedValue(REVIEW_VECTOR_INDEX),
  } };
  const result = await prepare(db as any, 10000);
  expect(result).toMatchObject({ database: 'appalert_test', syntheticReviews: 18, evidenceRows: 19, reservedInputBound: 0 });
  expect(collections.users.updateOne).toHaveBeenCalledTimes(2); expect(collections.reviews.updateOne).toHaveBeenCalledTimes(18);
  expect(collections.ai_evidence.updateOne).toHaveBeenCalledTimes(19);
  expect(collections.ai_evidence.createSearchIndex).toHaveBeenCalledWith({ name: REVIEW_VECTOR_INDEX,
    type: 'vectorSearch', definition: reviewVectorIndexDefinition() });
  expect(global.fetch).not.toHaveBeenCalled();
});
