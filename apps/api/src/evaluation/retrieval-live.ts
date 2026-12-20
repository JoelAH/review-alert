import mongoose, { Types } from 'mongoose';
import { writeFileSync } from 'node:fs';
import { EMBEDDING_PROFILE, PROFILE_ID, embeddingInput, hash, reviewHash } from '../libs/ingestion/identity';
import { REVIEW_VECTOR_INDEX, reviewVectorIndexDefinition, matchesReviewVectorIndex } from '../libs/search/vector-index';
import { retrieveReviews, ReviewVectorSearchSchema } from '../libs/search/retrieve-reviews';
import { invokeEmbeddings } from '../libs/ai/embeddings';
import { reserveUsage, settleUsage } from '../libs/ai/usage';
import { observeModelOperation } from '../libs/ai/observability';
import { RequestError } from '../libs/security/auth';
import { reviewRetrievalSettings } from '../libs/search/settings';
import { retrievalCorpus, retrievalDataset, seedReviewId, TENANT_A, TENANT_B, APP_A, APP_B, FOREIGN_APP } from './retrieval-dataset';
import { predictionTemplate, scoreRetrievalPredictions, retrievalDatasetHash, RetrievalPredictions } from './retrieval-score';

export const EVALUATION_DATABASE = 'appalert_test';
const ACTOR = 'retrieval-evaluation-owner-v1';
type Database = NonNullable<typeof mongoose.connection.db>;

export function liveArguments(args: string[]) {
  const mode = args[0];
  if (!['--check', '--prepare', '--run'].includes(mode)) throw new Error('EXPLICIT_MODE_REQUIRED');
  const values: Record<string, string> = {};
  let cachedOnly = false;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--cached-only' && !cachedOnly) { cachedOnly = true; continue; }
    if (!['--database', '--max-input-tokens', '--out'].includes(args[i]) || values[args[i]] || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('INVALID_ARGUMENTS');
    const key = args[i];
    values[key] = args[++i];
  }
  if (values['--database'] !== EVALUATION_DATABASE) throw new Error('EVALUATION_DATABASE_REQUIRED');
  if (cachedOnly && (mode !== '--run' || values['--max-input-tokens'])) throw new Error('INVALID_CACHED_ONLY_MODE');
  const maxTokens = cachedOnly ? 0 : Number(values['--max-input-tokens']);
  if (mode !== '--check' && !cachedOnly && (!/^\d+$/.test(values['--max-input-tokens'] || '') || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 20000)) throw new Error('EXPLICIT_TOKEN_BOUND_REQUIRED');
  if (mode === '--run' && !values['--out']) throw new Error('OUTPUT_REQUIRED');
  if (mode !== '--run' && values['--out']) throw new Error('INVALID_OUTPUT_MODE');
  return { mode, maxTokens, cachedOnly, out: values['--out'] };
}
export function assertEvaluationDatabase(db: Pick<Database, 'databaseName'>) {
  if (db.databaseName !== EVALUATION_DATABASE) throw new Error('WRONG_DATABASE');
}
export function fixtureDocuments() {
  const date = new Date('2026-11-01T12:00:00Z');
  const app = (id: string) => ({ _id: new Types.ObjectId(id), appId: `synthetic-${id}`, appName: 'Synthetic evaluation app', store: 'GooglePlay', url: 'https://play.google.com/store/apps/details?id=synthetic.eval' });
  const users = [{ _id: new Types.ObjectId(TENANT_A), uid: ACTOR, email: 'retrieval-owner@example.invalid', apps: [app(APP_A), app(APP_B)] },
    { _id: new Types.ObjectId(TENANT_B), uid: 'retrieval-evaluation-foreign-v1', email: 'foreign@example.invalid', apps: [app(FOREIGN_APP)] }]
    .map(row => ({ ...row, retrievalFixture: retrievalDatasetHash }));
  const reviews = retrievalCorpus.filter(r => r.reviewId !== seedReviewId(19)).map(r => ({
    _id: new Types.ObjectId(r.reviewId), user: new Types.ObjectId(r.tenantId), appId: new Types.ObjectId(r.appId),
    name: 'Synthetic reviewer', comment: r.eligible ? r.text : `${r.text} Edited since embedding.`, date, rating: r.rating,
    appVersion: r.appVersion, retrievalFixture: retrievalDatasetHash,
  }));
  return { users, reviews, date };
}
async function assertFixtureOnly(db: Database) {
  assertEvaluationDatabase(db);
  for (const name of ['users', 'reviews', 'ai_evidence', 'retrieval_eval_vectors']) {
    if (await db.collection(name).countDocuments({ retrievalFixture: { $ne: retrievalDatasetHash } }, { limit: 1, maxTimeMS: 3000 })) {
      throw new Error('UNRELATED_TEST_DATA_PRESENT');
    }
  }
}
function evaluationPolicy() {
  // Process-local policy for synthetic internal-service tests, never deployment
  // or Firebase settings. Production app flags/environment files stay unchanged.
  process.env.AI_SEMANTIC_SEARCH_ENABLED = 'true'; process.env.AI_OWNER_UIDS = ACTOR;
  process.env.LANGSMITH_TRACING = 'false'; process.env.LANGCHAIN_TRACING_V2 = 'false'; process.env.AI_TRACE_EXPORT_ENABLED = 'false';
  return { model: EMBEDDING_PROFILE.model, pricing: 'embedding' as const,
    limits: { global: 100000, tenant: 100000, user: 100000 }, maxRequests: 1000, globalCostLimit: 10000 };
}
export async function vectorsFor(db: Database, texts: string[], budget: { remaining: number }, cachedOnly = false) {
  assertEvaluationDatabase(db);
  const inputs = texts.map(embeddingInput);
  const collection = db.collection<any>('retrieval_eval_vectors');
  const cached = await collection.find({ _id: { $in: inputs.map(i => i.inputHash) }, retrievalFixture: retrievalDatasetHash, profileId: PROFILE_ID }).toArray();
  const vectors = new Map<string, number[]>();
  for (const row of cached) {
    if (!ReviewVectorSearchSchema.shape.queryVector.safeParse(row.vector).success) throw new Error('INVALID_CACHED_VECTOR');
    vectors.set(row._id, row.vector);
  }
  const missing = [...new Map(inputs.filter(i => !vectors.has(i.inputHash)).map(i => [i.inputHash, i])).values()];
  if (missing.length) {
    if (cachedOnly) throw new Error('CACHED_VECTOR_REQUIRED');
    const bound = missing.reduce((n, i) => n + i.tokenBound, 0);
    if (missing.length > 32 || bound > 25000 || bound > budget.remaining) throw new Error('RUN_TOKEN_BOUND_EXCEEDED');
    if (!process.env.OPENAI_API_KEY) throw new Error('PROVIDER_CONFIGURATION_REQUIRED');
    const config = evaluationPolicy(), context = { tenantId: TENANT_A, actorUid: ACTOR, appIds: [APP_A, APP_B] };
    const reservation = await reserveUsage(context, config, { inputTokens: bound, outputTokens: 0 });
    budget.remaining -= bound;
    let settled = false;
    try {
      const result = await observeModelOperation(context, missing.length, config, attempt =>
        attempt(missing.length, 0, () => invokeEmbeddings(missing.map(i => i.text))), 'search.embedding');
      await settleUsage(reservation, result.usage); settled = true;
      for (let i = 0; i < missing.length; i++) {
        const vector = result.vectors[i];
        if (!ReviewVectorSearchSchema.shape.queryVector.safeParse(vector).success) throw new Error('INVALID_PROVIDER_VECTOR');
        await collection.updateOne({ _id: missing[i].inputHash }, { $setOnInsert: { vector, profileId: PROFILE_ID,
          retrievalFixture: retrievalDatasetHash } }, { upsert: true });
        vectors.set(missing[i].inputHash, vector);
      }
    } catch (error) {
      if (!settled) await settleUsage(reservation).catch(() => undefined);
      throw error;
    }
  }
  return inputs.map(i => vectors.get(i.inputHash)!);
}
async function indexStatus(db: Database) {
  try {
    const indexes = await db.collection('ai_evidence').listSearchIndexes().toArray() as Array<{
      name: string; type?: string; latestDefinition?: unknown; status?: string; queryable?: boolean;
    }>;
    return indexes.find(i => i.name === REVIEW_VECTOR_INDEX) || null;
  } catch { throw new Error('INDEX_INSPECTION_UNAVAILABLE'); }
}
export async function prepare(db: Database, maxTokens: number) {
  await assertFixtureOnly(db);
  const budget = { remaining: maxTokens };
  const vectors = await vectorsFor(db, retrievalCorpus.map(r => r.text), budget);
  const fixture = fixtureDocuments();
  for (const [name, rows] of [['users', fixture.users], ['reviews', fixture.reviews]] as const) {
    for (const row of rows) await db.collection<any>(name).updateOne({ _id: row._id, retrievalFixture: retrievalDatasetHash }, { $setOnInsert: row }, { upsert: true });
  }
  for (let i = 0; i < retrievalCorpus.length; i++) {
    const row = retrievalCorpus[i], input = embeddingInput(row.text);
    const evidence = { _id: hash('retrieval-eval', retrievalDatasetHash, row.reviewId, PROFILE_ID),
      tenantId: new Types.ObjectId(row.tenantId), appId: new Types.ObjectId(row.appId), sourceId: new Types.ObjectId(row.reviewId),
      sourceType: 'review', sourceContentHash: reviewHash(row.text), inputHash: input.inputHash, profileId: PROFILE_ID,
      ...EMBEDDING_PROFILE, vector: vectors[i], status: 'ready', rating: row.rating, appVersion: row.appVersion,
      reviewDate: fixture.date, retrievalFixture: retrievalDatasetHash };
    await db.collection<any>('ai_evidence').updateOne({ _id: evidence._id, retrievalFixture: retrievalDatasetHash }, { $setOnInsert: evidence }, { upsert: true });
  }
  let index = await indexStatus(db);
  if (index && (index.type !== 'vectorSearch' || !matchesReviewVectorIndex(index.latestDefinition))) throw new Error('EXISTING_INDEX_MISMATCH');
  if (!index) {
    await db.collection('ai_evidence').createSearchIndex({ name: REVIEW_VECTOR_INDEX, type: 'vectorSearch', definition: reviewVectorIndexDefinition() });
    index = await indexStatus(db);
  }
  return { database: EVALUATION_DATABASE, syntheticUsers: 2, syntheticReviews: fixture.reviews.length, evidenceRows: 19,
    indexName: REVIEW_VECTOR_INDEX, indexStatus: index?.status || 'BUILDING', reservedInputBound: maxTokens - budget.remaining };
}
export async function runEvaluation(db: Database, maxTokens: number, cachedOnly = false) {
  reviewRetrievalSettings(); // Fail before work if a server cutoff is misconfigured.
  await assertFixtureOnly(db); evaluationPolicy();
  const index = await indexStatus(db);
  if (!index || index.status !== 'READY' || index.queryable !== true || !matchesReviewVectorIndex(index.latestDefinition)) throw new Error('INDEX_NOT_READY');
  const fixture = fixtureDocuments();
  if (await db.collection('users').countDocuments({ retrievalFixture: retrievalDatasetHash }) !== 2 ||
      await db.collection('reviews').countDocuments({ retrievalFixture: retrievalDatasetHash }) !== fixture.reviews.length ||
      await db.collection('ai_evidence').countDocuments({ retrievalFixture: retrievalDatasetHash }) !== 19) throw new Error('FIXTURE_NOT_READY');
  // Verify search ingestion coverage with actual queries, not index READY alone.
  for (const r of retrievalCorpus) {
    const row = await db.collection('ai_evidence').findOne({ sourceId: new Types.ObjectId(r.reviewId), retrievalFixture: retrievalDatasetHash });
    const hits = await db.collection('ai_evidence').aggregate([{ $vectorSearch: { index: REVIEW_VECTOR_INDEX, path: 'vector',
      queryVector: row!.vector, numCandidates: 100, limit: 30, filter: { tenantId: new Types.ObjectId(r.tenantId),
        appId: new Types.ObjectId(r.appId), profileId: PROFILE_ID, status: 'ready', sourceType: 'review' } } }, { $project: { _id: 1 } }], { maxTimeMS: 3000 }).toArray();
    if (!hits.some(hit => hit._id === row!._id)) throw new Error('INDEX_INGESTION_PENDING');
  }
  const normal = retrievalDataset.filter(c => !c.expectedError), budget = { remaining: maxTokens };
  const vectors = await vectorsFor(db, normal.map(c => c.query), budget, cachedOnly);
  const predictions: RetrievalPredictions = { ...predictionTemplate(), predictions: [] };
  let next = 0;
  for (const c of retrievalDataset) {
    try {
      const queryVector = c.expectedError ? vectors[0] : vectors[next++];
      const reviews = await retrieveReviews(ACTOR, { appIds: c.appIds, queryVector, profileId: PROFILE_ID, filters: c.filters });
      predictions.predictions.push({ caseId: c.caseId, reviewIds: reviews.map(r => r.reviewId) });
    } catch (error) {
      predictions.predictions.push({ caseId: c.caseId, reviewIds: [], errorCode: error instanceof RequestError && error.statusCode === 403 ? 'FORBIDDEN' : 'UNAVAILABLE' });
    }
  }
  return { predictions, report: { ...scoreRetrievalPredictions(predictions), mode: 'atlas-service-evaluation',
    provenance: 'synthetic-corpus-direct-backend', database: EVALUATION_DATABASE,
    createdAt: new Date().toISOString(), reservedInputBound: maxTokens - budget.remaining, cachedOnly,
    notice: 'Real embeddings/vector retrieval; synthetic labels await human review. No browser, Firebase, or deployed Lambda path was tested.' } };
}
export async function main(args = process.argv.slice(2)) {
  const settings = liveArguments(args);
  if (process.env.AI_RETRIEVAL_EVAL_ENABLED !== 'true' || !process.env.AI_RETRIEVAL_EVAL_DB_URI) throw new Error('EXPLICIT_EVALUATION_CONNECTION_REQUIRED');
  // dbName overrides the URI database for every default-connection model. Auth
  // options remain in the original URI. Never change the application's DB_URI.
  await mongoose.connect(process.env.AI_RETRIEVAL_EVAL_DB_URI, { dbName: EVALUATION_DATABASE, autoCreate: false, autoIndex: false,
    serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000, socketTimeoutMS: 10000 });
  try {
    const db = mongoose.connection.db!; assertEvaluationDatabase(db);
    if (settings.mode === '--check') {
      await db.command({ ping: 1 });
      const index = await indexStatus(db).catch(() => null);
      const result = { database: EVALUATION_DATABASE, connected: true, indexStatus: index?.status || 'missing-or-unavailable' };
      console.log(JSON.stringify(result)); return result;
    }
    if (settings.mode === '--prepare') { const result = await prepare(db, settings.maxTokens); console.log(JSON.stringify(result)); return result; }
    // Refuse an existing output before any billable work. Exclusive creation
    // also prevents a concurrent runner from overwriting another result.
    const fd = (await import('node:fs')).openSync(settings.out, 'wx', 0o600);
    try {
      const result = await runEvaluation(db, settings.maxTokens, settings.cachedOnly);
      writeFileSync(fd, JSON.stringify(result, null, 2) + '\n');
      console.log(JSON.stringify({ output: settings.out, metrics: result.report.metrics, diagnosticTargetsMet: result.report.diagnosticTargetsMet,
        productionGateEligible: false, reservedInputBound: result.report.reservedInputBound }));
      return result;
    } finally { (await import('node:fs')).closeSync(fd); }
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) {
  // Explicit evaluation-only variable; no fallback to DB_URI.
  require('dotenv').config();
  main().catch(error => {
    const safe = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'EVALUATION_FAILED';
    console.error('Retrieval evaluation stopped:', safe, '(raw connection/provider details omitted)'); process.exitCode = 1;
  });
}
