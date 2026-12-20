import mongoose from 'mongoose';
import { openSync, writeFileSync, closeSync } from 'node:fs';
import { S3Client, GetBucketCorsCommand } from '@aws-sdk/client-s3';
import { S3DocumentStorage, documentStorageConfig } from '../libs/documents/storage';
import { documentEmbeddingInput, embeddingInput, DOCUMENT_EMBEDDING_PROFILE } from '../libs/ingestion/identity';
import { documentVectorIndexDefinition, matchesDocumentVectorIndex, DOCUMENT_VECTOR_INDEX, DOCUMENT_VECTOR_COLLECTION, DocumentSearchIndex } from '../libs/search/document-vector-index';

export const DOCUMENT_DEMO = Object.freeze({
  database: 'appalert_test', filename: 'staging-login-notes.md',
  text: '# Login issue\nVersion 2.4 login fails offline. Workaround: connect to the internet before signing in.\n',
  query: 'login fails offline', maxModelCalls: 2, maxInputTokens: 256,
});
export function documentDemoPlan() {
  const document = documentEmbeddingInput(DOCUMENT_DEMO.text), query = embeddingInput(DOCUMENT_DEMO.query);
  const inputBound = document.tokenBound + query.tokenBound;
  if (inputBound > DOCUMENT_DEMO.maxInputTokens) throw new Error('DEMO_TOKEN_LIMIT_EXCEEDED');
  return { feature: '07D5 document staging preparation', mode: 'offline-plan', database: DOCUMENT_DEMO.database,
    fixture: { filename: DOCUMENT_DEMO.filename, text: DOCUMENT_DEMO.text, query: DOCUMENT_DEMO.query,
      bytes: Buffer.byteLength(DOCUMENT_DEMO.text), expectedChunkCount: 1 },
    proposedLiveBudget: { maxModelCalls: DOCUMENT_DEMO.maxModelCalls, maxInputTokens: DOCUMENT_DEMO.maxInputTokens,
      conservativeInputBound: inputBound, model: DOCUMENT_EMBEDDING_PROFILE.model, dimensions: DOCUMENT_EMBEDDING_PROFILE.dimensions,
      stages: ['one document embedding', 'one query embedding'], paidRetries: 0, judgeCalls: 0 },
    index: { collection: DOCUMENT_VECTOR_COLLECTION, name: DOCUMENT_VECTOR_INDEX, definition: documentVectorIndexDefinition() },
    execution: ['Upload this synthetic document through the authenticated UI.', 'Extract and verify exactly one chunk.',
      'Generate the document and query embeddings within a durable run-specific budget.', 'Verify real vector retrieval and filename/heading citation.',
      'Cancel the document and verify it is no longer retrieved, then verify scoped cleanup.'],
    modelApiCalls: 0, externalWrites: 0, liveExecutionImplemented: false, liveExecutionApproved: false,
    note: 'This command cannot execute AI calls, uploads, fixture writes, deployment, index creation or cleanup. Live run budget enforcement is a required future gate, not an enabled runner.',
  };
}
export function stagingSettings(env = process.env) {
  if (env.DOCUMENT_STAGING_CHECK_ENABLED !== 'true' || !env.DOCUMENT_STAGING_DB_URI) throw new Error('EXPLICIT_STAGING_CONNECTION_REQUIRED');
  const uri = new URL(env.DOCUMENT_STAGING_DB_URI);
  if (!['mongodb:', 'mongodb+srv:'].includes(uri.protocol) || uri.pathname !== `/${DOCUMENT_DEMO.database}` || uri.hash ||
      Array.from(uri.searchParams.keys()).some(key => key.toLowerCase() === 'dbname')) throw new Error('ISOLATED_DATABASE_REQUIRED');
  const storage = documentStorageConfig(env);
  if (storage.bucket !== `appreviewquest-docs-${storage.owner}-${storage.region}-dev`) throw new Error('DEDICATED_DEV_BUCKET_REQUIRED');
  const origin = new URL(env.DOCUMENT_STAGING_ORIGIN || 'http://localhost:8000');
  if (origin.origin !== (env.DOCUMENT_STAGING_ORIGIN || 'http://localhost:8000') || origin.username || origin.password ||
      (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)))) throw new Error('INVALID_STAGING_ORIGIN');
  const ceiling = env.AI_EMBEDDING_MAX_DB_BYTES ? Number(env.AI_EMBEDDING_MAX_DB_BYTES) : undefined;
  if (ceiling !== undefined && (!/^\d+$/.test(env.AI_EMBEDDING_MAX_DB_BYTES!) || !Number.isSafeInteger(ceiling) || ceiling < 1)) throw new Error('INVALID_DB_BUDGET');
  return { uri: env.DOCUMENT_STAGING_DB_URI, storage, origin: origin.origin, ceiling };
}
export async function inspectDocumentStaging(settings: ReturnType<typeof stagingSettings>) {
  const report = { feature: '07D5 document staging preparation', mode: 'read-only-check', database: DOCUMENT_DEMO.database,
    databaseConnected: false, storageHeadroom: 'unknown', vectorIndex: 'unavailable', bucketSafeguards: false, corsInspected: false, corsOriginAllowed: false,
    checks: [] as { name: string; passed: boolean }[], modelApiCalls: 0, externalWrites: 0, deploymentPerformed: false,
    preflightPassed: false, liveDemoReady: false,
    remainingGates: ['Review actual Atlas tier, remaining cluster-wide index slots and storage headroom.',
      'Review and authorize any needed index/deployment/CORS changes; no automatic infrastructure changes.',
      'Verify deployed APIs use the isolated database and scoped execution identity.',
      'Bind a test app to an authorized staging Firebase session without modifying customer records.',
      'Add durable run-specific enforcement of two model attempts / 256 input tokens, no paid retries or judge calls.',
      'Run the real browser flow and verify citations, cancellation and scoped cleanup.'],
  };
  const connection = mongoose.createConnection(settings.uri, { dbName: DOCUMENT_DEMO.database, autoCreate: false, autoIndex: false,
    serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 3000 });
  try {
    await connection.asPromise();
    if (connection.db?.databaseName !== DOCUMENT_DEMO.database) throw new Error('WRONG_DATABASE');
    await connection.db.command({ ping: 1, maxTimeMS: 1000 }); report.databaseConnected = true;
    try {
      const stats = await connection.db.command({ dbStats: 1, scale: 1, maxTimeMS: 2000 });
      const used = stats.dataSize + stats.indexSize;
      if (Number.isFinite(used) && used >= 0 && settings.ceiling) report.storageHeadroom = used < settings.ceiling * 0.7 ? 'below-70-percent' : 'at-or-above-70-percent';
    } catch { /* Unknown is not a capacity pass. */ }
    try {
      const indexes = await connection.db.collection(DOCUMENT_VECTOR_COLLECTION).listSearchIndexes({ maxTimeMS: 2000 }).toArray();
      const index: DocumentSearchIndex | undefined = indexes.find(index => index.name === DOCUMENT_VECTOR_INDEX);
      report.vectorIndex = !index ? 'missing' : index.type !== 'vectorSearch' || !matchesDocumentVectorIndex(index.latestDefinition)
        ? 'definition-mismatch' : index.status === 'READY' && index.queryable === true ? 'ready' : 'not-ready';
    } catch (error) { if ((error as any)?.code === 26) report.vectorIndex = 'missing'; }
  } catch { /* Never include connection URLs, credentials or raw driver errors. */ }
  finally { await connection.close().catch(() => undefined); }
  const client = new S3Client({ region: settings.storage.region, maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED' });
  try {
    try { await new S3DocumentStorage(settings.storage, client).verify(); report.bucketSafeguards = true; } catch { /* Fail closed. */ }
    try {
      const cors = await client.send(new GetBucketCorsCommand({ Bucket: settings.storage.bucket, ExpectedBucketOwner: settings.storage.owner }), { abortSignal: AbortSignal.timeout(5000) });
      report.corsInspected = true;
      const headers = ['content-type', 'if-none-match', 'x-amz-checksum-sha256', 'x-amz-server-side-encryption', 'x-amz-expected-bucket-owner'];
      report.corsOriginAllowed = !!cors.CORSRules?.some(rule => rule.AllowedOrigins?.includes(settings.origin) && rule.AllowedMethods?.includes('PUT') &&
        headers.every(header => rule.AllowedHeaders?.map(h => h.toLowerCase()).includes(header)));
    } catch { /* Not permission to relax bucket configuration. */ }
  } finally { client.destroy(); }
  report.checks = [{ name: 'isolated_database_connected', passed: report.databaseConnected },
    { name: 'configured_storage_headroom', passed: report.storageHeadroom === 'below-70-percent' },
    { name: 'matching_document_index_ready', passed: report.vectorIndex === 'ready' },
    { name: 'private_bucket_safeguards', passed: report.bucketSafeguards }, { name: 'planned_browser_origin_allowed', passed: report.corsOriginAllowed }];
  report.preflightPassed = report.checks.every(check => check.passed);
  return report;
}

export async function main(args = process.argv.slice(2)) {
  if (!['--plan', '--check'].includes(args[0]) || !([1, 3].includes(args.length)) || (args.length === 3 && (args[1] !== '--out' || !args[2]))) throw new Error('EXPLICIT_MODE_REQUIRED');
  const settings = args[0] === '--check' ? stagingSettings() : undefined;
  const fd = args.length === 3 ? openSync(args[2], 'wx', 0o600) : undefined;
  try {
    const result = settings ? await inspectDocumentStaging(settings) : documentDemoPlan();
    if (fd !== undefined) writeFileSync(fd, JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally { if (fd !== undefined) closeSync(fd); }
}
if (require.main === module) {
  require('dotenv').config();
  main().then(report => { if ('preflightPassed' in report && !report.preflightPassed) process.exitCode = 1; }).catch(() => {
    console.error('Document staging preparation failed. Check explicit isolated configuration; raw service errors are omitted.'); process.exitCode = 1;
  });
}
