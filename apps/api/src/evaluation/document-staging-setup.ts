import mongoose from 'mongoose';
import { openSync, writeFileSync, closeSync } from 'node:fs';
import { DOCUMENT_DEMO, stagingSettings } from './document-staging';
import { DOCUMENT_VECTOR_COLLECTION, DOCUMENT_VECTOR_INDEX, documentVectorIndexDefinition,
  matchesDocumentVectorIndex, DocumentSearchIndex } from '../libs/search/document-vector-index';

type Database = NonNullable<typeof mongoose.connection.db>;
export function stagingSetupPlan() {
  return { feature: '07D6 reviewable staging setup', database: DOCUMENT_DEMO.database,
    index: { collection: DOCUMENT_VECTOR_COLLECTION, name: DOCUMENT_VECTOR_INDEX, type: 'vectorSearch', definition: documentVectorIndexDefinition() },
    proposedChanges: ['Create the empty knowledge_vectors collection in appalert_test only if absent.',
      'Create document_chunks_vector_v1 only if missing; never replace an existing index.',
      'Separately update the existing dedicated dev storage stack with EnableLocalhostUploads=true after approval.'],
    cors: { template: 'apps/api/infra/document-storage.yml', parameter: 'EnableLocalhostUploads', default: 'false',
      allowedDevOrigin: 'http://localhost:8000', existingOriginRetained: true, newResources: 0 },
    requiredBeforeIndexWrite: ['DOCUMENT_STAGING_INDEX_APPROVED=true', 'DOCUMENT_STAGING_CAPACITY_REVIEWED=true',
      'Explicit /appalert_test staging URI and positive AI_EMBEDDING_MAX_DB_BYTES allocation.',
      'Operator verifies actual tier, cluster-wide index slots and capacity; never purchase an upgrade automatically.'],
    modelApiCalls: 0, applied: false,
    rollback: ['Disable the localhost parameter through the same reviewed storage stack.',
      'If an applied index must be removed, separately review its exact name/namespace and users first; this tool has no drop mode.'],
  };
}
export function indexApplySettings(env = process.env) {
  if (env.DOCUMENT_STAGING_INDEX_APPROVED !== 'true' || env.DOCUMENT_STAGING_CAPACITY_REVIEWED !== 'true') throw new Error('EXPLICIT_INDEX_APPROVAL_REQUIRED');
  const settings = stagingSettings(env);
  if (!settings.ceiling) throw new Error('EXPLICIT_STORAGE_ALLOCATION_REQUIRED');
  return { ...settings, ceiling: settings.ceiling };
}

// Only this fixed isolated namespace. No fixture writes, model calls, index
// replacement/drop, paid infrastructure upgrades, deployment or S3 mutation.
export async function prepareDocumentIndex(db: Database, ceiling: number) {
  if (db.databaseName !== DOCUMENT_DEMO.database) throw new Error('ISOLATED_DATABASE_REQUIRED');
  if (!Number.isSafeInteger(ceiling) || ceiling < 1) throw new Error('EXPLICIT_STORAGE_ALLOCATION_REQUIRED');
  const report = { database: DOCUMENT_DEMO.database, collection: DOCUMENT_VECTOR_COLLECTION, indexName: DOCUMENT_VECTOR_INDEX,
    collectionSubmissionAttempted: false, collectionCreated: false, indexSubmissionAttempted: false, indexCreationConfirmed: false, existingIndex: false,
    indexState: 'not-inspected', modelApiCalls: 0, errorCode: undefined as string | undefined };
  try {
    const stats = await db.command({ dbStats: 1, scale: 1, maxTimeMS: 2000 });
    const used = stats.dataSize + stats.indexSize;
    if (!Number.isFinite(used) || used < 0 || used + 16384 >= ceiling * 0.7) throw new Error('STORAGE_HEADROOM_REQUIRED');
    const present = await db.listCollections({ name: DOCUMENT_VECTOR_COLLECTION }, { nameOnly: true }).toArray();
    const collection = db.collection(DOCUMENT_VECTOR_COLLECTION);
    if (present.length) {
      const indexes = await collection.listSearchIndexes({ maxTimeMS: 2000 }).toArray();
      const index: DocumentSearchIndex | undefined = indexes.find(index => index.name === DOCUMENT_VECTOR_INDEX);
      if (index) {
        if (index.type !== 'vectorSearch' || !matchesDocumentVectorIndex(index.latestDefinition)) throw new Error('EXISTING_INDEX_MISMATCH');
        report.existingIndex = true;
        report.indexState = index.status === 'READY' && index.queryable === true ? 'ready' : 'not-ready';
        return report;
      }
      if (await collection.countDocuments({}, { limit: 1, maxTimeMS: 2000 })) throw new Error('NONEMPTY_COLLECTION_REQUIRES_REVIEW');
    } else {
      report.collectionSubmissionAttempted = true;
      await db.createCollection(DOCUMENT_VECTOR_COLLECTION, { maxTimeMS: 3000 });
      report.collectionCreated = true;
    }
    report.indexSubmissionAttempted = true; // An interrupted response may still commit.
    await collection.createSearchIndex({ name: DOCUMENT_VECTOR_INDEX, type: 'vectorSearch', definition: documentVectorIndexDefinition() });
    report.indexCreationConfirmed = true;
    report.indexState = 'submitted-not-yet-verified';
  } catch (error) {
    const allowed = ['STORAGE_HEADROOM_REQUIRED', 'EXISTING_INDEX_MISMATCH', 'NONEMPTY_COLLECTION_REQUIRES_REVIEW'];
    report.errorCode = error instanceof Error && allowed.includes(error.message) ? error.message : 'STAGING_INDEX_SETUP_FAILED';
    // Do not automatically retry or delete a collection/index on ambiguity.
  }
  return report;
}

export async function main(args = process.argv.slice(2)) {
  if (args[0] === '--plan' && (args.length === 1 || (args.length === 3 && args[1] === '--out' && args[2]))) {
    const plan = stagingSetupPlan();
    const fd = args.length === 3 ? openSync(args[2], 'wx', 0o600) : undefined;
    try {
      if (fd !== undefined) writeFileSync(fd, JSON.stringify(plan, null, 2) + '\n');
      console.log(JSON.stringify(plan, null, 2)); return plan;
    } finally { if (fd !== undefined) closeSync(fd); }
  }
  if (args.length !== 3 || args[0] !== '--apply-index' || args[1] !== '--out' || !args[2]) throw new Error('EXPLICIT_MODE_REQUIRED');
  const settings = indexApplySettings();
  const fd = openSync(args[2], 'wx', 0o600);
  let connection: ReturnType<typeof mongoose.createConnection> | undefined;
  try {
    connection = mongoose.createConnection(settings.uri, { dbName: DOCUMENT_DEMO.database, autoCreate: false, autoIndex: false,
      retryReads: false, retryWrites: false, serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 10000 });
    await connection.asPromise();
    const report = await prepareDocumentIndex(connection.db!, settings.ceiling);
    writeFileSync(fd, JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
    return report;
  } finally { await connection?.close().catch(() => undefined); closeSync(fd); }
}
if (require.main === module) {
  require('dotenv').config();
  main().then(result => { if ('errorCode' in result && result.errorCode) process.exitCode = 1; }).catch(() => {
    console.error('Staging setup stopped. Check approval/configuration and inspect existing state before any retry; raw service errors omitted.'); process.exitCode = 1;
  });
}
