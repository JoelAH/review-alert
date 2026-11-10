import type mongoose from 'mongoose';
import { EMBEDDING_PROFILE, PROFILE_ID } from '../ingestion/identity';
import { EVIDENCE_COLLECTION, REVIEW_VECTOR_INDEX, matchesReviewVectorIndex } from './vector-index';

type Database = Pick<NonNullable<typeof mongoose.connection.db>, 'command' | 'collection'>;
const finiteCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// Administrative diagnostics only. No app queries, content export, model calls,
// index mutations, or inference that a MongoDB version proves an Atlas tier.
export async function inspectVectorReadiness(db: Database, maxDbBytes?: number) {
  const report = {
    collection: EVIDENCE_COLLECTION, indexName: REVIEW_VECTOR_INDEX, dimensions: EMBEDDING_PROFILE.dimensions,
    version: null as string | null, versionMeetsPilotBaseline: false,
    dataAndOrdinaryIndexBytes: null as number | null, configuredDbBudgetBytes: maxDbBytes ?? null,
    storageHeadroom: 'unknown' as 'unknown' | 'below-70-percent' | 'at-or-above-70-percent',
    readyProfileRows: null as number | null, malformedReadyRows: null as number | null,
    searchIndexesOnCollection: null as number | null,
    vectorIndex: 'inspection-unavailable' as 'inspection-unavailable' | 'missing' | 'definition-mismatch' | 'not-ready' | 'ready',
    readyForLiveSearchTest: false,
    manualChecks: ['Confirm Atlas tier and actual storage allowance in the UI.',
      'Confirm cluster-wide Search/Vector index slots in the UI; collection counts are not cluster totals.',
      'Run an authorized live retrieval test; this diagnostic does not execute vector search.'],
  };
  if (maxDbBytes !== undefined && (!Number.isSafeInteger(maxDbBytes) || maxDbBytes < 1)) throw new Error('INVALID_DB_BUDGET');
  try {
    const info = await db.command({ buildInfo: 1, maxTimeMS: 2000 });
    const match = typeof info.version === 'string' ? info.version.match(/^(\d+)\.(\d+)\.(\d+)/) : null;
    if (match) {
      const [major, minor, patch] = match.slice(1).map(Number);
      report.version = `${major}.${minor}.${patch}`;
      report.versionMeetsPilotBaseline = major > 7 || (major === 7 && (minor > 0 || patch >= 2));
    }
  } catch { /* Some deployments/roles restrict inspection. Remain unknown. */ }
  try {
    const stats = await db.command({ dbStats: 1, scale: 1, maxTimeMS: 2000 });
    if (finiteCount(stats.dataSize) && finiteCount(stats.indexSize) && finiteCount(stats.dataSize + stats.indexSize)) {
      report.dataAndOrdinaryIndexBytes = stats.dataSize + stats.indexSize;
      if (maxDbBytes) report.storageHeadroom = report.dataAndOrdinaryIndexBytes < maxDbBytes * 0.7
        ? 'below-70-percent' : 'at-or-above-70-percent';
    }
  } catch { /* Does not imply the DB is empty or that a free tier has headroom. */ }
  const evidence = db.collection(EVIDENCE_COLLECTION);
  const profile = { sourceType: 'review', profileId: PROFILE_ID, status: 'ready' };
  try {
    const count = await evidence.countDocuments({ ...profile, model: EMBEDDING_PROFILE.model,
      dimensions: EMBEDDING_PROFILE.dimensions, pipelineVersion: EMBEDDING_PROFILE.pipelineVersion }, { maxTimeMS: 2000 });
    if (finiteCount(count)) report.readyProfileRows = count;
    // Return only a count, never review content, identifiers, or vector values.
    const invalid = await evidence.aggregate([
      { $match: profile },
      { $project: { valid: { $and: [
        { $eq: ['$model', EMBEDDING_PROFILE.model] }, { $eq: ['$dimensions', EMBEDDING_PROFILE.dimensions] },
        { $eq: ['$pipelineVersion', EMBEDDING_PROFILE.pipelineVersion] },
        { $eq: [{ $cond: [{ $isArray: '$vector' }, { $size: '$vector' }, -1] }, EMBEDDING_PROFILE.dimensions] },
      ] } } },
      { $match: { valid: { $ne: true } } }, { $count: 'count' },
    ], { maxTimeMS: 2000 }).toArray();
    const countInvalid = invalid.length ? invalid[0].count : 0;
    if (finiteCount(countInvalid)) report.malformedReadyRows = countInvalid;
  } catch { /* Missing permission/unsupported command is not a passing result. */ }
  try {
    const indexes = await evidence.listSearchIndexes({ maxTimeMS: 2000 }).toArray();
    report.searchIndexesOnCollection = indexes.length;
    const index: { name: string; type?: unknown; latestDefinition?: unknown; status?: unknown; queryable?: unknown } | undefined =
      indexes.find(item => item.name === REVIEW_VECTOR_INDEX);
    if (!index) report.vectorIndex = 'missing';
    else if (index.type !== 'vectorSearch' || !matchesReviewVectorIndex(index.latestDefinition)) report.vectorIndex = 'definition-mismatch';
    else report.vectorIndex = index.status === 'READY' && index.queryable === true ? 'ready' : 'not-ready';
  } catch { /* Free-cluster/role restrictions may require checking the Atlas UI. */ }
  report.readyForLiveSearchTest = report.versionMeetsPilotBaseline && report.storageHeadroom === 'below-70-percent' &&
    (report.readyProfileRows ?? 0) > 0 && report.malformedReadyRows === 0 && report.vectorIndex === 'ready';
  return report;
}
