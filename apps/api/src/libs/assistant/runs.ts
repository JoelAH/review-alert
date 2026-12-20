import mongoose, { Types } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { AssistantInput, AssistantRequest, Evidence } from './contract';
import { authorizeAssistant } from './access';
import { investigateFeedback } from './service';
import { ensureStorageBudget } from '../jobs/storage-budget';
import { RequestError } from '../security/auth';
import { redactReview } from '../ai/classification-schema';
import { ReviewModel } from '../models/review';
import { KnowledgeDocumentModel, DocumentChunkSetModel } from '../models/knowledge-document';
import { publishedEmbeddingFilter } from '../documents/processing-policy';
import { DOCUMENT_PROFILE_ID } from '../ingestion/identity';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const db = () => { if (!mongoose.connection.db) throw new Error('ASSISTANT_DB_UNAVAILABLE'); return mongoose.connection.db; };
export async function submitAssistant(actorUid: string, input: unknown) {
  const parsed = AssistantInput.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid assistant request', 400);
  const request = { ...parsed.data, question: redactReview(parsed.data.question) }, tenantId = await authorizeAssistant(actorUid, request.appIds);
  const actorHash = hash(actorUid), runId = hash(['assistant-v1', String(tenantId), actorHash, request.requestId]);
  const collection = db().collection<any>('assistant_runs'), fingerprint = hash(request);
  const existing = await collection.findOne({ _id: runId, tenantId, actorHash }, { maxTimeMS: 1000 });
  if (existing) {
    if (existing.fingerprint !== fingerprint) throw new RequestError('Request ID already used for different content', 409);
    return { runId, status: existing.status, dispatch: existing.status === 'queued' };
  }
  await ensureStorageBudget(0.7, 1);
  const slots = db().collection<any>('assistant_slots'), now = new Date();
  try { await slots.updateOne({ _id: String(tenantId) }, { $setOnInsert: { activeUntil: new Date(0), minute: 0, requests: 0 } }, { upsert: true, maxTimeMS: 1000 }); }
  catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  const minute = Math.floor(+now / 60000);
  await slots.updateOne({ _id: String(tenantId), minute: { $ne: minute } }, { $set: { minute, requests: 0 } }, { maxTimeMS: 1000 });
  const admitted = await slots.findOneAndUpdate({ _id: String(tenantId), activeUntil: { $lte: now }, minute, requests: { $lt: 10 } },
    { $set: { activeRun: runId, activeUntil: new Date(+now + 120000) }, $inc: { requests: 1 } }, { returnDocument: 'after', includeResultMetadata: false, maxTimeMS: 1000 });
  if (!admitted) throw new RequestError('Another investigation is active or the request limit was reached', 429);
  try {
    await collection.insertOne({ _id: runId, tenantId, actorHash, actorUid, fingerprint, request,
      status: 'queued', createdAt: now, expiresAt: new Date(+now + 7 * 86400000), purgeAt: new Date(+now + 90 * 86400000) });
  } catch {
    // A lost insert response must not release another concurrent run's slot.
    const saved = await collection.findOne({ _id: runId, tenantId, actorHash, fingerprint }, { maxTimeMS: 1000 });
    if (!saved) throw new RequestError('Submission outcome is uncertain; retry the same request ID', 503);
  }
  return { runId, status: 'queued', dispatch: true };
}
export async function workAssistant(runId: string, deadlineAt: number, investigate = investigateFeedback) {
  if (!/^[a-f0-9]{64}$/.test(runId) || !Number.isFinite(deadlineAt) || Date.now() + 65000 > deadlineAt || process.env.AI_ASSISTANT_ENABLED !== 'true') return;
  const collection = db().collection<any>('assistant_runs'), slots = db().collection<any>('assistant_slots');
  const token = randomUUID(), now = new Date();
  const run = await collection.findOne({ _id: runId, status: 'queued', expiresAt: { $gt: now } }, { maxTimeMS: 1000 });
  if (!run) return;
  const scope = await authorizeAssistant(run.actorUid, run.request.appIds);
  if (String(scope) !== String(run.tenantId)) throw new Error('ASSISTANT_TENANT_CHANGED');
  const slot = await slots.findOneAndUpdate({ _id: String(scope), activeRun: runId, activeUntil: { $gt: now } },
    { $set: { activeUntil: new Date(+now + 120000) } }, { returnDocument: 'after', includeResultMetadata: false, maxTimeMS: 1000 });
  if (!slot) { await collection.updateOne({ _id: runId, status: 'queued' }, { $set: { status: 'failed', error: 'DISPATCH_EXPIRED' } }); return; }
  const claim = await collection.updateOne({ _id: runId, status: 'queued' }, { $set: { status: 'running', token,
    startedAt: now, leaseUntil: new Date(+now + 110000) } }, { maxTimeMS: 1000 });
  if (claim.modifiedCount !== 1) return;
  const fence = { _id: runId, tenantId: scope, status: 'running', token, leaseUntil: { $gt: new Date() } };
  try {
    const result = await investigate(run.actorUid, AssistantInput.parse(run.request), deadlineAt, async evidence => {
      const registered = await collection.updateOne({ _id: runId, token, status: 'running' }, { $set: {
        evidenceDocumentIds: evidence.flatMap(item => item.reference.documentId ? [item.reference.documentId] : []),
      } }, { maxTimeMS: 1000 });
      if (registered.modifiedCount !== 1) throw new Error('RUN_REVOKED');
    });
    await authorizeAssistant(run.actorUid, run.request.appIds);
    await collection.updateOne({ ...fence, leaseUntil: { $gt: new Date() } }, { $set: { status: 'completed', result, completedAt: new Date() },
      $unset: { token: '', leaseUntil: '' } }, { maxTimeMS: 1000 });
  } catch {
    // Never automatically reclaim a running/failed execution: it may be billed.
    await collection.updateOne({ _id: runId, token, status: 'running' }, { $set: { status: 'failed', error: 'INVESTIGATION_FAILED_NO_AUTO_RETRY' },
      $unset: { token: '', leaseUntil: '' } }, { maxTimeMS: 1000 }).catch(() => undefined);
  } finally {
    await slots.updateOne({ _id: String(scope), activeRun: runId }, { $set: { activeUntil: new Date() } }, { maxTimeMS: 1000 }).catch(() => undefined);
  }
}
async function currentSources(actorUid: string, tenantId: Types.ObjectId, request: AssistantRequest, evidence: Omit<Evidence, 'text'>[]) {
  await authorizeAssistant(actorUid, request.appIds);
  for (const item of evidence) {
    const ref = item.reference;
    if (!request.appIds.includes(ref.appId)) return false;
    let text: string | undefined;
    if (item.kind === 'review') {
      const row = await ReviewModel.findOne({ _id: ref.reviewId, user: tenantId, appId: ref.appId }).select({ comment: 1 }).maxTimeMS(1000).lean();
      text = row?.comment;
    } else {
      const parent = await KnowledgeDocumentModel.findOne({ _id: ref.documentId, tenantId, appId: ref.appId, state: 'chunked',
        revision: ref.revision, chunkSetId: ref.chunkSetId, ...publishedEmbeddingFilter(DOCUMENT_PROFILE_ID) }).maxTimeMS(1000).lean();
      if (!parent) return false;
      const set = await DocumentChunkSetModel.findOne({ _id: ref.chunkSetId, tenantId, appId: ref.appId, documentId: ref.documentId,
        revision: ref.revision, sourceSha256: parent.sha256 }).maxTimeMS(1000).lean();
      text = set?.chunks?.find(chunk => chunk.ordinal === ref.chunkOrdinal)?.text;
    }
    if (!text || createHash('sha256').update(redactReview(text).slice(0, 2000)).digest('hex') !== ref.contentHash) return false;
  }
  return true;
}
export async function readAssistant(actorUid: string, runId: string) {
  if (!/^[a-f0-9]{64}$/.test(runId)) throw new RequestError('Invalid run ID', 400);
  const runs = db().collection<any>('assistant_runs');
  const run = await runs.findOne({ _id: runId, actorHash: hash(actorUid), expiresAt: { $gt: new Date() } }, { maxTimeMS: 1000 });
  if (!run) throw new RequestError('Run not found', 404);
  const tenantId = await authorizeAssistant(actorUid, run.request.appIds);
  if (String(tenantId) !== String(run.tenantId)) throw new RequestError('Run not found', 404);
  if (['queued', 'running'].includes(run.status) && Date.now() > new Date(run.startedAt || run.createdAt).getTime() + 120000) {
    await runs.updateOne({ _id: runId, status: run.status }, { $set: { status: 'failed', error: 'EXECUTION_EXPIRED_NO_AUTO_RETRY' } });
    return { runId, status: 'failed', error: 'EXECUTION_EXPIRED_NO_AUTO_RETRY' };
  }
  if (run.status === 'completed' && !await currentSources(actorUid, tenantId, run.request, run.result.evidence)) return { runId, status: 'sources_changed', error: 'Start a new question; evidence changed or was removed.' };
  return { runId, status: run.status, ...(run.status === 'completed' ? { result: run.result, generatedAt: run.completedAt } : {}),
    ...(run.error ? { error: run.error } : {}) };
}
export async function reconcileAssistantRuns(deadlineAt: number) {
  const collection = db().collection<any>('assistant_runs');
  await collection.updateMany({ expiresAt: { $lt: new Date() } }, { $set: { status: 'expired' }, $unset: { result: '', 'request.question': '', actorUid: '' } }, { maxTimeMS: 1000 });
  await collection.deleteMany({ purgeAt: { $lt: new Date() } }, { maxTimeMS: 1000 });
  await db().collection('ai_tool_events').deleteMany({ expiresAt: { $lt: new Date() } }, { maxTimeMS: 1000 });
  if (process.env.AI_ASSISTANT_ENABLED !== 'true') return;
  const pending = await collection.find({ status: 'queued', createdAt: { $gt: new Date(Date.now() - 120000) } }, { maxTimeMS: 1000 }).limit(1).toArray();
  for (const run of pending) await workAssistant(run._id, deadlineAt);
}


