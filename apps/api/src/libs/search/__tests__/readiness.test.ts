import { reviewVectorIndexDefinition, matchesReviewVectorIndex, REVIEW_VECTOR_INDEX, VECTOR_FILTER_FIELDS } from '../vector-index';
import { inspectVectorReadiness } from '../readiness';
import { PROFILE_ID } from '../../ingestion/identity';
import { diagnosticSettings, main } from '../../../evaluation/vector-setup-cli';

function database() {
  const evidence = {
    countDocuments: jest.fn().mockResolvedValue(10),
    aggregate: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
    listSearchIndexes: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([{ name: REVIEW_VECTOR_INDEX,
      type: 'vectorSearch', queryable: true, status: 'READY', latestDefinition: reviewVectorIndexDefinition(),
      statusDetail: [{ hostname: 'private-host-do-not-export' }] }]) }),
  };
  const db = { command: jest.fn().mockImplementation(async command => command.buildInfo
    ? { version: '8.0.17' } : { dataSize: 100000, indexSize: 10000 }),
  collection: jest.fn().mockReturnValue(evidence) };
  return { db, evidence };
}

it('defines a 512-D cosine index with tenant/app and metadata prefilters within the Free JSON size limit', () => {
  const definition = reviewVectorIndexDefinition();
  expect(definition.fields[0]).toEqual({ type: 'vector', path: 'vector', numDimensions: 512, similarity: 'cosine' });
  expect(VECTOR_FILTER_FIELDS).toEqual(expect.arrayContaining(['tenantId', 'appId', 'profileId', 'status', 'rating', 'reviewDate']));
  expect(Buffer.byteLength(JSON.stringify(definition))).toBeLessThan(3072);
  expect(matchesReviewVectorIndex(definition)).toBe(true);
});

it.each(['tenantId', 'appId', 'profileId', 'status'])('rejects a definition missing the %s prefilter', path => {
  const definition = reviewVectorIndexDefinition();
  definition.fields = definition.fields.filter(field => field.path !== path);
  expect(matchesReviewVectorIndex(definition)).toBe(false);
});

it('rejects incompatible dimensions or multiple vector spaces', () => {
  const definition = reviewVectorIndexDefinition();
  (definition.fields[0] as any).numDimensions = 384;
  expect(matchesReviewVectorIndex(definition)).toBe(false);
  definition.fields.push({ type: 'vector', path: 'otherVector', numDimensions: 512, similarity: 'cosine' });
  expect(matchesReviewVectorIndex(definition)).toBe(false);
  expect(matchesReviewVectorIndex(null)).toBe(false);
});

it('reports prerequisites from read-only metadata without exporting hostnames, vectors, or source content', async () => {
  const { db, evidence } = database();
  const report = await inspectVectorReadiness(db as any, 1000000);
  expect(report).toMatchObject({ version: '8.0.17', storageHeadroom: 'below-70-percent', readyProfileRows: 10,
    malformedReadyRows: 0, vectorIndex: 'ready', searchIndexesOnCollection: 1, readyForLiveSearchTest: true });
  expect(evidence.countDocuments).toHaveBeenCalledWith(expect.objectContaining({ sourceType: 'review', profileId: PROFILE_ID, status: 'ready' }), { maxTimeMS: 2000 });
  expect(db.command.mock.calls.map(([command]) => Object.keys(command)[0])).toEqual(['buildInfo', 'dbStats']);
  expect(JSON.stringify(report)).not.toContain('private-host-do-not-export');
  expect(report.manualChecks).toHaveLength(3); // Does not certify tier, cluster-wide slots, or retrieval.
});

it.each(['BUILDING', 'STALE', 'FAILED'])('does not treat queryable %s indexes as ready', async status => {
  const { db, evidence } = database();
  evidence.listSearchIndexes.mockReturnValue({ toArray: jest.fn().mockResolvedValue([{ name: REVIEW_VECTOR_INDEX,
    type: 'vectorSearch', queryable: true, status, latestDefinition: reviewVectorIndexDefinition() }]) });
  expect(await inspectVectorReadiness(db as any, 1000000)).toMatchObject({ vectorIndex: 'not-ready', readyForLiveSearchTest: false });
});

it('keeps unsupported/denied inspection unknown without exposing raw server errors', async () => {
  const { db, evidence } = database();
  db.command.mockRejectedValue(new Error('mongodb://secret-credentials'));
  evidence.countDocuments.mockRejectedValue(new Error('secret-review-text'));
  evidence.listSearchIndexes.mockReturnValue({ toArray: jest.fn().mockRejectedValue(new Error('private server response')) });
  const report = await inspectVectorReadiness(db as any, 1000000);
  expect(report).toMatchObject({ version: null, storageHeadroom: 'unknown', readyProfileRows: null,
    vectorIndex: 'inspection-unavailable', readyForLiveSearchTest: false });
  expect(JSON.stringify(report)).not.toContain('secret');
});

it('blocks readiness for malformed rows, storage pressure, or an unspecified allocation', async () => {
  const { db, evidence } = database();
  evidence.aggregate.mockReturnValue({ toArray: jest.fn().mockResolvedValue([{ count: 2 }]) });
  expect(await inspectVectorReadiness(db as any, 1000000)).toMatchObject({ malformedReadyRows: 2, readyForLiveSearchTest: false });
  expect(await inspectVectorReadiness(db as any, 100000)).toMatchObject({ storageHeadroom: 'at-or-above-70-percent', readyForLiveSearchTest: false });
  expect(await inspectVectorReadiness(db as any)).toMatchObject({ storageHeadroom: 'unknown', readyForLiveSearchTest: false });
});

it('distinguishes missing and incompatible indexes from a successful inspection', async () => {
  const { db, evidence } = database();
  evidence.listSearchIndexes.mockReturnValueOnce({ toArray: jest.fn().mockResolvedValue([]) });
  expect((await inspectVectorReadiness(db as any, 1000000)).vectorIndex).toBe('missing');
  evidence.listSearchIndexes.mockReturnValueOnce({ toArray: jest.fn().mockResolvedValue([{ name: REVIEW_VECTOR_INDEX, type: 'search' }]) });
  expect((await inspectVectorReadiness(db as any, 1000000)).vectorIndex).toBe('definition-mismatch');
});

it('prints a definition offline by default and requires separate explicit diagnostic credentials', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  expect(await main([])).toEqual(reviewVectorIndexDefinition());
  expect(global.fetch).not.toHaveBeenCalled();
  expect(() => diagnosticSettings({ DB_URI: 'mongodb://production/default' })).toThrow('DIAGNOSTIC_DISABLED');
  expect(() => diagnosticSettings({ AI_SEARCH_DIAGNOSTIC_ENABLED: 'true', AI_SEARCH_DIAGNOSTIC_DB_URI: 'mongodb://localhost:27017/' })).toThrow('EXPLICIT_DATABASE_REQUIRED');
  expect(diagnosticSettings({ AI_SEARCH_DIAGNOSTIC_ENABLED: 'true', AI_SEARCH_DIAGNOSTIC_DB_URI: 'mongodb://localhost:27017/development' }))
    .toEqual({ uri: 'mongodb://localhost:27017/development', maxDbBytes: undefined });
  await expect(main(['--create'])).rejects.toThrow('INVALID_ARGUMENTS');
});
