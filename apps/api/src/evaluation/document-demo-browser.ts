import mongoose from 'mongoose';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { authenticateSession } from '../libs/security/auth';
import { fixtureForActor, prepareDemoIdentity } from './document-demo-launcher';
import { stagingSettings, DOCUMENT_DEMO } from './document-staging';
import { startDocumentUpload, completeDocumentUpload, cancelDocumentUpload, listDocuments } from '../libs/documents/uploads';
import { ownedDocument } from '../libs/documents/drafts';
import { KnowledgeDocumentModel } from '../libs/models/knowledge-document';
import { processDocumentExtractions } from '../libs/documents/ingestion';
import { cleanupDemoFixture } from './document-demo-cleanup';

const origin = 'http://localhost:8000';
export const demoBrowserInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['setup', 'upload', 'status']) }),
  z.strictObject({ action: z.enum(['complete', 'extract', 'cancel']), documentId: z.uuid() }),
  z.strictObject({ action: z.literal('cleanup'), documentId: z.uuid().optional() }),
]);
const disabled = ['AI_CLASSIFICATION_ENABLED', 'AI_REVIEW_JOBS_ENABLED', 'AI_EMBEDDINGS_ENABLED', 'AI_DOCUMENT_EMBEDDINGS_ENABLED',
  'AI_DOCUMENT_SEARCH_ENABLED', 'AI_SEMANTIC_SEARCH_ENABLED', 'DOCUMENT_CLEANUP_ENABLED', 'DOCUMENT_RECOVERY_ENABLED',
  'AI_TRACE_EXPORT_ENABLED', 'LANGSMITH_TRACING', 'LANGCHAIN_TRACING_V2'];
export function assertBrowserPolicy() {
  if (process.env.NODE_ENV !== 'development' || process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.DOCUMENT_DEMO_BROWSER_ENABLED !== 'true' || process.env.DOCUMENT_STAGING_FIXTURE_APPROVED !== 'true' ||
      disabled.some(key => process.env[key] !== 'false') || process.env.OPENAI_API_KEY || process.env.LANGSMITH_API_KEY ||
      process.env.DOCUMENT_UPLOADS_ENABLED !== 'true' || process.env.DOCUMENT_EXTRACTION_ENABLED !== 'true' ||
      !/^[a-f0-9]{64}$/.test(process.env.DOCUMENT_DEMO_BRIDGE_KEY || '')) throw new Error('UNSAFE_LOCAL_DEMO_POLICY');
}
export async function dispatchBrowserDemo(uid: string, raw: unknown, ceiling: number) {
  assertBrowserPolicy();
  const input = demoBrowserInput.parse(raw), db = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || db?.databaseName !== DOCUMENT_DEMO.database) throw new Error('ISOLATED_DATABASE_REQUIRED');
  if (!(process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).includes(uid)) throw new Error('DEMO_OWNER_REQUIRED');
  if (input.action === 'setup') return prepareDemoIdentity(db, uid, ceiling);
  if (input.action === 'cleanup') return cleanupDemoFixture(db, uid, input.documentId);
  const fixture = fixtureForActor(uid), tenantId = String(fixture._id), appId = String(fixture.apps[0]._id);
  const prepared = await db.collection('users').findOne({ _id: fixture._id, uid, documentDemoFixture: fixture.documentDemoFixture,
    documentDemoActorHash: fixture.documentDemoActorHash, 'apps.0._id': fixture.apps[0]._id, 'apps.1': { $exists: false } }, { maxTimeMS: 1000 });
  if (!prepared) throw new Error('PREPARE_DEMO_IDENTITY_FIRST');
  if (input.action === 'status') return { appId, ...await listDocuments(uid, appId) };
  if (input.action === 'upload') {
    // One tiny fixture per prepared app, including unfinished/cancelled drafts.
    // HTTP operations are serialized; restart rechecks persistent documents.
    if (await KnowledgeDocumentModel.exists({ tenantId, appId })) throw new Error('DEMO_UPLOAD_ALREADY_ATTEMPTED');
    return startDocumentUpload(uid, { appId, filename: DOCUMENT_DEMO.filename, contentType: 'text/markdown',
      sizeBytes: Buffer.byteLength(DOCUMENT_DEMO.text), sha256: createHash('sha256').update(DOCUMENT_DEMO.text).digest('hex') });
  }
  if (!('documentId' in input)) throw new Error('DEMO_DOCUMENT_ID_REQUIRED');
  const document = await ownedDocument(uid, input.documentId, false);
  if (String(document.tenantId) !== tenantId || String(document.appId) !== appId || document.filename !== DOCUMENT_DEMO.filename) throw new Error('DEMO_DOCUMENT_SCOPE_REQUIRED');
  if (input.action === 'cancel') return cancelDocumentUpload(uid, input.documentId);
  if (input.action === 'complete') return completeDocumentUpload(uid, input.documentId);
  if (document.sha256 !== createHash('sha256').update(DOCUMENT_DEMO.text).digest('hex')) throw new Error('DEMO_FIXED_SOURCE_REQUIRED');
  const result = await processDocumentExtractions(Date.now() + 60000, undefined, undefined, { tenantId, appId, documentId: input.documentId });
  return { documentId: input.documentId, ...result };
}
export function browserRequestHandler(ceiling: number) {
  let busy = false;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
    try {
      assertBrowserPolicy();
      if (req.method !== 'POST' || req.url !== '/demo' || req.headers.host !== '127.0.0.1:4319' || req.headers.origin !== origin) return reply(403, { message: 'Local demo request denied.' });
      const key = req.headers['x-demo-key'];
      if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key), Buffer.from(process.env.DOCUMENT_DEMO_BRIDGE_KEY!))) return reply(403, { message: 'Local demo request denied.' });
      const uid = await authenticateSession({ authorization: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined });
      if (busy) return reply(409, { message: 'Another demo operation is running. Refresh status before retrying.' });
      busy = true;
      try {
        if (req.headers['content-type'] !== 'application/json') return reply(400, { message: 'JSON required.' });
        let size = 0; const chunks: Buffer[] = [];
        for await (const bytes of req) { size += bytes.length; if (size > 2048) return reply(413, { message: 'Request too large.' }); chunks.push(Buffer.from(bytes)); }
        return reply(200, await dispatchBrowserDemo(uid, JSON.parse(Buffer.concat(chunks).toString('utf8')), ceiling));
      } finally { busy = false; }
    } catch { reply(503, { message: 'Local demo operation could not be confirmed. Refresh status before retrying.' }); }
  };
}
export async function main(args = process.argv.slice(2)) {
  if (args.length !== 1 || args[0] !== '--serve') throw new Error('EXPLICIT_SERVE_MODE_REQUIRED');
  assertBrowserPolicy(); const settings = stagingSettings();
  if (settings.origin !== origin || !settings.ceiling || mongoose.connection.readyState !== 0) throw new Error('DEDICATED_LOCAL_PROCESS_REQUIRED');
  await mongoose.connect(settings.uri, { dbName: DOCUMENT_DEMO.database, autoCreate: false, autoIndex: false,
    retryReads: false, retryWrites: false, serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 5000 });
  const server = createServer({ maxHeaderSize: 16000, requestTimeout: 65000, headersTimeout: 10000 }, browserRequestHandler(settings.ceiling));
  try { await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(4319, '127.0.0.1', resolve); }); }
  catch { await mongoose.disconnect(); throw new Error('LOCAL_DEMO_LISTEN_FAILED'); }
  console.log('Document setup backend listening on http://127.0.0.1:4319; AI calls are disabled.');
  return server;
}
if (require.main === module) {
  require('dotenv').config();
  main().catch(() => { console.error('Local document setup server failed; raw errors are omitted.'); process.exitCode = 1; });
}
