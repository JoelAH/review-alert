import { createHash, timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { documentDemoBudget, DemoApproval, DemoStage } from './document-demo-budget';
import { DOCUMENT_DEMO } from './document-staging';
import { ownedDocument } from '../libs/documents/drafts';
import { embedDocumentChunks } from '../libs/documents/embeddings';
import { invokeEmbeddings } from '../libs/ai/embeddings';
import { searchDocuments } from '../libs/search/search-documents';

export type DocumentDemoRuntimeApproval = DemoApproval & { documentId: string };
const stoppedFlags = ['AI_CLASSIFICATION_ENABLED', 'AI_REVIEW_JOBS_ENABLED', 'AI_SEMANTIC_SEARCH_ENABLED',
  'DOCUMENT_CLEANUP_ENABLED', 'DOCUMENT_EXTRACTION_ENABLED', 'AI_TRACE_EXPORT_ENABLED', 'LANGSMITH_TRACING', 'LANGCHAIN_TRACING_V2'];

/** Internal adapter for a dedicated local process. Does not connect, start a
 * server/scheduler, load .env, authenticate a cookie, or create user fixtures. */
export async function openDocumentDemoRuntime(approval: DocumentDemoRuntimeApproval, verifiedActorUid: string) {
  z.uuid().parse(approval.documentId);
  approval = { ...approval, expiresAt: new Date(approval.expiresAt) };
  const check = async () => {
    if (process.env.DOCUMENT_DEMO_RUNTIME_ENABLED !== 'true' || process.env.NODE_ENV !== 'development' ||
        process.env.AWS_LAMBDA_FUNCTION_NAME || stoppedFlags.some(flag => process.env[flag] !== 'false')) throw new Error('DEMO_LOCAL_RUNTIME_REQUIRED');
    const db = mongoose.connection.db;
    if (mongoose.connection.readyState !== 1 || db?.databaseName !== DOCUMENT_DEMO.database) throw new Error('DEMO_ISOLATED_DATABASE_REQUIRED');
    const actor = createHash('sha256').update(verifiedActorUid).digest('hex');
    if (!/^[a-f0-9]{64}$/.test(approval.actorHash) || !timingSafeEqual(Buffer.from(actor), Buffer.from(approval.actorHash))) throw new Error('DEMO_ACTOR_MISMATCH');
    // This is the same ownership service used by the real API. The UID must be
    // produced by authenticateSession before constructing this runtime.
    const document = await ownedDocument(verifiedActorUid, approval.documentId, false);
    if (String(document.tenantId) !== approval.tenantId || String(document.appId) !== approval.appId) throw new Error('DEMO_SCOPE_MISMATCH');
    if (document.sha256 !== createHash('sha256').update(DOCUMENT_DEMO.text).digest('hex') || document.state !== 'chunked') throw new Error('DEMO_PREPARED_FIXTURE_REQUIRED');
    return db;
  };
  const db = await check();
  const budget = documentDemoBudget(db, approval);
  await budget.open();
  const provider = (stage: DemoStage): typeof invokeEmbeddings => async texts => {
    if (texts.length !== 1) throw new Error('DEMO_SINGLE_INPUT_REQUIRED');
    if (await check() !== db) throw new Error('DEMO_CONNECTION_CHANGED');
    // Real service authorization, monthly reservation and tracing wrap this
    // adapter. Only the final one-request provider boundary is charged here.
    return budget.execute(stage, texts[0], text => invokeEmbeddings([text]));
  };
  return {
    async embedDocument(deadlineAt: number) {
      if (await check() !== db) throw new Error('DEMO_CONNECTION_CHANGED');
      const result = await embedDocumentChunks(verifiedActorUid, approval.documentId, deadlineAt, provider('document'));
      if (result.complete) await budget.confirmDocumentReady();
      return result;
    },
    async search(deadlineAt: number) {
      if (await check() !== db) throw new Error('DEMO_CONNECTION_CHANGED');
      return searchDocuments(verifiedActorUid, { appIds: [approval.appId], documentIds: [approval.documentId], query: DOCUMENT_DEMO.query },
        deadlineAt, provider('query'));
    },
  };
}
