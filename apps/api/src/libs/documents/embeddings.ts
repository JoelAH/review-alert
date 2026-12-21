import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { KnowledgeDocumentModel, DocumentChunkSetModel, DocumentVectorModel } from '../models/knowledge-document';
import { UserModel } from '../models/user';
import { ownedDocument, ownsApp } from './drafts';
import { ExtractionResult } from './extraction-contract';
import { assertAIOwner, positiveInteger, usageBudgetConfig } from '../ai/config';
import { AIError, safeAIError } from '../ai/errors';
import { invokeEmbeddings } from '../ai/embeddings';
import { reserveUsage, settleUsage, cancelUsage } from '../ai/usage';
import { observeModelOperation } from '../ai/observability';
import { ensureStorageBudget } from '../jobs/storage-budget';
import { claimPipelineSlot } from '../jobs/review-jobs';
import { DOCUMENT_EMBEDDING_PROFILE as profile, DOCUMENT_PROFILE_ID as profileId, documentEmbeddingInput, hash } from '../ingestion/identity';
import { processingVersionFilter } from './processing-policy';

const vectorSchema = z.array(z.number().finite()).length(profile.dimensions).refine(v => v.some(n => n !== 0));
const eligible = (now: Date) => ({ $or: [
  { embeddingStatus: { $exists: false } }, { embeddingStatus: 'pending' as const },
  { embeddingStatus: 'deferred' as const, embeddingAvailableAt: { $lte: now } },
  { embeddingStatus: 'leased' as const, embeddingLeaseUntil: { $lt: now } },
] });
export function documentEmbeddingConfig(actorUid: string) {
  if (process.env.AI_DOCUMENT_EMBEDDINGS_ENABLED !== 'true' || process.env.AI_EMBEDDINGS_ENABLED !== 'true') throw new AIError('AI_DISABLED');
  assertAIOwner(actorUid);
  positiveInteger('AI_EMBEDDING_MAX_DB_BYTES');
  return { ...usageBudgetConfig(), model: profile.model, pricing: 'embedding' as const };
}

// Internal backend entry point; actor UID must come from verified auth or the
// database-backed scheduler. One batch (<=12 chunks, <=25k conservative tokens).
// No automatic replay of a possibly billed provider request.
export async function embedDocumentChunks(actorUid: string, documentId: string, deadlineAt: number, embed = invokeEmbeddings) {
  const config = documentEmbeddingConfig(actorUid);
  if (!Number.isFinite(deadlineAt) || Date.now() + 30000 >= deadlineAt) throw new AIError('AI_TIME_BUDGET');
  const doc = await ownedDocument(actorUid, documentId, false);
  if (doc.state !== 'chunked' || !doc.chunkSetId) throw new AIError('AI_INVALID_INPUT');
  const source = { _id: documentId, tenantId: doc.tenantId, appId: doc.appId, state: 'chunked' as const,
    chunkSetId: doc.chunkSetId, revision: doc.revision, sha256: doc.sha256, extractionProfile: doc.extractionProfile, ...processingVersionFilter(doc) };
  // A crashed calling stage may already have spent money. Stop, even if no
  // vectors exist. A future explicit recovery can inspect ledger/cache evidence.
  if (doc.embeddingStatus === 'calling') {
    await KnowledgeDocumentModel.updateOne({ ...source, embeddingStatus: 'calling', embeddingLeaseToken: doc.embeddingLeaseToken,
      embeddingLeaseUntil: { $lt: new Date() } }, { $set: { embeddingStatus: 'uncertain', embeddingError: 'AI_PROVIDER_FAILED' },
      $unset: { embeddingLeaseToken: '', embeddingLeaseUntil: '' } }, { maxTimeMS: 1000 });
    return { stored: 0, complete: false };
  }
  const token = randomUUID();
  const claimed = await KnowledgeDocumentModel.findOneAndUpdate({ ...source, ...eligible(new Date()) }, {
    $set: { embeddingStatus: 'leased' as const, embeddingLeaseToken: token, embeddingLeaseUntil: new Date(Date.now() + 60000) },
  }, { new: true, maxTimeMS: 1000 }).lean();
  if (!claimed) return { stored: 0, complete: doc.embeddingStatus === 'embedded' && doc.embeddingProfileId === profileId };
  let stage: 'leased' | 'calling' = 'leased';
  let providerStarted = false, stored = 0;
  let reservation: Awaited<ReturnType<typeof reserveUsage>> | undefined;
  const fence = () => ({ ...source, embeddingStatus: stage, embeddingLeaseToken: token, embeddingLeaseUntil: { $gt: new Date() } });
  const requireCurrent = async () => {
    documentEmbeddingConfig(actorUid); // Recheck kill switches before spending/persisting.
    const owner = await UserModel.findOne({ _id: doc.tenantId, uid: actorUid }).select({ 'apps._id': 1 }).lean();
    if (!owner || !ownsApp(owner, String(doc.appId)) || !await KnowledgeDocumentModel.exists(fence())) throw new AIError('AI_DISABLED');
    if (Date.now() + 3000 >= deadlineAt) throw new AIError('AI_TIME_BUDGET');
  };
  try {
    const set = await DocumentChunkSetModel.findOne({ _id: doc.chunkSetId, tenantId: doc.tenantId, appId: doc.appId,
      documentId, revision: doc.revision, sourceSha256: doc.sha256, profile: doc.extractionProfile }).lean();
    const parsed = ExtractionResult.safeParse(set && { profile: set.profile, pageCount: set.pageCount,
      emptyPages: set.emptyPages, textBytes: set.textBytes, chunks: set.chunks });
    if (!parsed.success || parsed.data.chunks.length !== doc.chunkCount || parsed.data.chunks.some((chunk, i) =>
      chunk.ordinal !== i || createHash('sha256').update(chunk.text).digest('hex') !== chunk.sha256)) throw new AIError('AI_INVALID_INPUT');
    const scope = { tenantId: doc.tenantId, appId: doc.appId, documentId, chunkSetId: doc.chunkSetId,
      revision: doc.revision, sourceSha256: doc.sha256, profileId };
    const inputs = parsed.data.chunks.map(chunk => ({ chunk, input: documentEmbeddingInput(chunk.text),
      id: hash('document-vector-v1', String(doc.tenantId), String(doc.appId), documentId, doc.chunkSetId, chunk.ordinal, profileId) }));
    // Reindex validates saved vectors too, rather than treating a row ID as proof
    // of a usable embedding. Bounded by the extraction's 300-chunk maximum.
    const existing = await DocumentVectorModel.find(scope).select('+vector').lean();
    const done = new Set(existing.filter(row => row.dimensions === profile.dimensions && row.model === profile.model &&
      row.pipelineVersion === profile.pipelineVersion && vectorSchema.safeParse(row.vector).success && inputs.some(item => item.id === row._id &&
      item.input.inputHash === row.inputHash && item.chunk.sha256 === row.chunkSha256)).map(row => row._id));
    const pending = inputs.filter(item => !done.has(item.id));
    const batch: typeof inputs = [], seen = new Set<string>();
    let maximumTokens = 0;
    for (const item of pending) {
      const additional = seen.has(item.input.inputHash) ? 0 : item.input.tokenBound;
      if (batch.length >= 12 || maximumTokens + additional > 25000) break;
      batch.push(item); seen.add(item.input.inputHash); maximumTokens += additional;
    }
    if (batch.length) {
      await ensureStorageBudget(0.8, batch.length);
      for (const item of batch) await claimPipelineSlot('evidence', item.id);
    }
    const vectors = new Map<string, number[]>();
    for (const item of batch) {
      if (vectors.has(item.input.inputHash)) continue;
      const cache = await DocumentVectorModel.findOne({ tenantId: doc.tenantId, appId: doc.appId, profileId,
        model: profile.model, dimensions: profile.dimensions, pipelineVersion: profile.pipelineVersion,
        inputHash: item.input.inputHash }).select('+vector').lean();
      const checked = vectorSchema.safeParse(cache?.vector);
      if (checked.success) vectors.set(item.input.inputHash, checked.data);
    }
    const missing = [...new Map(batch.filter(item => !vectors.has(item.input.inputHash)).map(item => [item.input.inputHash, item.input])).values()];
    const bound = missing.reduce((sum, item) => sum + item.tokenBound, 0);
    if (bound > 25000) throw new AIError('AI_INVALID_INPUT');
    if (missing.length && doc.embeddingCacheOnly !== true) {
      await requireCurrent();
      if (Date.now() + 25000 >= deadlineAt) throw new AIError('AI_TIME_BUDGET');
      const context = { actorUid, tenantId: String(doc.tenantId), appIds: [String(doc.appId)], deadlineAt };
      reservation = await reserveUsage(context, config, { inputTokens: bound, outputTokens: 0 });
      await requireCurrent();
      const calling = await KnowledgeDocumentModel.updateOne(fence(), { $set: { embeddingStatus: 'calling', embeddingReservationId: reservation.id } }, { maxTimeMS: 1000 });
      if (!calling.modifiedCount) throw new AIError('AI_DISABLED');
      stage = 'calling';
      const result = await observeModelOperation(context, batch.length, config, async attempt => {
        if (Date.now() + 20000 >= deadlineAt) throw new AIError('AI_TIME_BUDGET');
        providerStarted = true;
        const response = await attempt(missing.length, 0, async () => {
          try { return await embed(missing.map(item => item.text)); }
          catch (error) { throw error instanceof AIError ? error : new AIError('AI_PROVIDER_FAILED'); }
        });
        const checked = z.object({ vectors: z.array(vectorSchema).length(missing.length),
          usage: z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.literal(0) }) }).safeParse(response);
        if (!checked.success) throw new AIError('AI_INVALID_OUTPUT');
        await settleUsage(reservation!, checked.data.usage);
        reservation = undefined;
        return checked.data;
      }, 'document.embedding');
      missing.forEach((input, i) => vectors.set(input.inputHash, result.vectors[i]));
    }
    for (const item of batch) {
      if (!vectors.has(item.input.inputHash)) continue;
      await requireCurrent();
      await DocumentVectorModel.updateOne({ _id: item.id, ...scope }, { $set: { ...scope,
        inputHash: item.input.inputHash, chunkSha256: item.chunk.sha256, chunkOrdinal: item.chunk.ordinal,
        model: profile.model, dimensions: profile.dimensions, pipelineVersion: profile.pipelineVersion,
        vector: vectors.get(item.input.inputHash)! }, $setOnInsert: { createdAt: new Date() } }, { upsert: true, runValidators: true, maxTimeMS: 1000 });
      stored++;
    }
    const complete = pending.length === stored;
    const approvalRequired = doc.embeddingCacheOnly === true && missing.length > 0;
    const saved = await KnowledgeDocumentModel.updateOne(fence(), { $set: {
      embeddingStatus: complete ? 'embedded' : approvalRequired ? 'approval_required' : 'pending',
      embeddingProfileId: profileId, ...(complete ? { embeddedAt: new Date(), activeEmbeddingProfileId: profileId } : {}),
      ...(approvalRequired ? { embeddingError: 'AI_COST_APPROVAL_REQUIRED' } : {}),
    }, $unset: { embeddingLeaseToken: '', embeddingLeaseUntil: '', embeddingAvailableAt: '', ...(approvalRequired ? {} : { embeddingError: '' }) } }, { maxTimeMS: 1000 });
    return { stored, complete: !!saved.modifiedCount && complete,
      ...(approvalRequired ? { paidApprovalRequired: true } : {}) };
  } catch (error) {
    if (reservation) await (providerStarted ? settleUsage(reservation) : cancelUsage(reservation)).catch(() => undefined);
    const code = error instanceof AIError ? safeAIError(error) : 'AI_PERSISTENCE_FAILED';
    await KnowledgeDocumentModel.updateOne(fence(), { $set: {
      embeddingStatus: providerStarted ? 'uncertain' : code === 'AI_INVALID_INPUT' ? 'failed' : 'deferred',
      embeddingError: code, embeddingAvailableAt: new Date(Date.now() + 2 * 3600000),
    }, $unset: { embeddingLeaseToken: '', embeddingLeaseUntil: '' } }, { maxTimeMS: 1000 }).catch(() => undefined);
    console.warn('document_embedding_failed', { code, calls_may_have_started: providerStarted });
    throw new AIError(code);
  }
}

export async function processDocumentEmbeddings(deadlineAt: number) {
  if (process.env.AI_DOCUMENT_EMBEDDINGS_ENABLED !== 'true' || process.env.AI_EMBEDDINGS_ENABLED !== 'true' || Date.now() + 30000 >= deadlineAt) return;
  const uids = (process.env.AI_OWNER_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!uids.length) return;
  const owners = await UserModel.find({ uid: { $in: uids } }).select({ _id: 1, uid: 1, 'apps._id': 1 }).lean();
  const scopes = owners.filter(owner => owner.apps?.length).map(owner => ({ tenantId: owner._id, appId: { $in: owner.apps.map(app => app._id) } }));
  if (!scopes.length) return;
  const now = new Date();
  const docs = await KnowledgeDocumentModel.find({ state: 'chunked' as const, $and: [{ $or: scopes }, { $or: [
    ...eligible(now).$or, { embeddingStatus: 'calling', embeddingLeaseUntil: { $lt: now } },
  ] }] }).sort({ embeddingAvailableAt: 1, extractedAt: 1 }).limit(1).lean();
  for (const doc of docs) {
    const owner = owners.find(owner => String(owner._id) === String(doc.tenantId));
    if (owner) await embedDocumentChunks(owner.uid, doc._id, deadlineAt);
  }
}

// Late writes from an interrupted/stale process are not published by the parent.
// Rotate old rows so an early active vector cannot starve orphan cleanup.
export async function pruneDocumentVectors(deadlineAt: number) {
  const rows = await DocumentVectorModel.find({ createdAt: { $lt: new Date(Date.now() - 86400000) } })
    .select({ _id: 1, tenantId: 1, documentId: 1, chunkSetId: 1, revision: 1, sourceSha256: 1 })
    .sort({ pruneCheckedAt: 1, createdAt: 1 }).limit(20).lean();
  for (const row of rows) {
    if (Date.now() + 1500 >= deadlineAt) break;
    const active = await KnowledgeDocumentModel.exists({ _id: row.documentId, tenantId: row.tenantId,
      state: 'chunked' as const, chunkSetId: row.chunkSetId, revision: row.revision, sha256: row.sourceSha256 });
    if (!active) await DocumentVectorModel.deleteOne({ _id: row._id, tenantId: row.tenantId }, { maxTimeMS: 1000 });
    else await DocumentVectorModel.updateOne({ _id: row._id, tenantId: row.tenantId }, { $set: { pruneCheckedAt: new Date() } }, { maxTimeMS: 1000 });
  }
}
