import { classificationPlan, ClassificationPlan, customerClassification } from './classification-policy';
import { AIUsageModel } from '../models/ai-usage';
import { notificationScope, record } from '../review-audit';
import { UserModel } from '../models/user';
import { automaticIndexing, eligibleScope, indexingScope, withCustomerIndexing } from './indexing-policy';
import { backfillReviewPage } from './backfill';
import { randomUUID } from 'node:crypto';
import { ReviewModel } from '../models/review';
import { AIJobModel, AIEvidenceModel, AIPipelineControlModel } from '../models/review-pipeline';
import { inputBound } from '../services/classify';
import { analyzeReviews } from '../services/review-analysis';
import { AIError, safeAIError, analysisFailureStatus } from '../ai/errors';
import { classificationConfig } from '../ai/config';
import { embeddingConfig, indexingEnabled, invokeEmbeddings } from '../ai/embeddings';
import { reserveUsage, cancelUsage, settleUsage } from '../ai/usage';
import { observeModelOperation } from '../ai/observability';
import { validateInputs } from '../ai/classification-schema';
import { ensureStorageBudget } from './storage-budget';
import { embeddingInput, EMBEDDING_PROFILE, PROFILE_ID, reviewHash, hash } from '../ingestion/identity';
import { claimReviewJob, recoverExpiredJobs, transitionJob, claimPipelineSlot, evidenceMetadata, ownerEnabled, reviewJobsEnabled, enqueueReviewJobs, queueClassification } from './review-jobs';

async function currentReview(job: any, tenantId: string, appId: string, plan?: ClassificationPlan) {
  const owner = await UserModel.findOne({ _id: tenantId, 'apps._id': appId });
  if (!owner || (plan ? plan.uid !== owner.uid : !ownerEnabled(owner.uid) && !indexingEnabled(tenantId,appId))) return undefined;
  const review = await ReviewModel.findOne({ _id: job.reviewId, user: tenantId, appId });
  if (!review) return undefined;
  const input = job.kind === 'embedding' ? embeddingInput(review.comment).inputHash : reviewHash(review.comment);
  if (input !== job.inputHash || (job.kind === 'embedding' && job.profileId !== PROFILE_ID)) return undefined;
  return { owner, review };
}

async function saveEvidence(job: any, review: any, vector: number[]) {
  await AIEvidenceModel.updateOne({ _id: job._id, tenantId: job.tenantId, appId: job.appId }, { $setOnInsert: {
    tenantId: job.tenantId, appId: job.appId, sourceId: review._id, sourceType: 'review', inputHash: job.inputHash,
    profileId: PROFILE_ID, model: EMBEDDING_PROFILE.model, dimensions: EMBEDDING_PROFILE.dimensions,
    pipelineVersion: EMBEDDING_PROFILE.pipelineVersion, vector, createdAt: new Date(),
  }, $set: evidenceMetadata(review) }, { upsert: true });
}

export async function processAppJobs(tenantId: string, appId: string, deadlineAt: number,
  _notify?: (review: any, owner: any) => Promise<void>, embed = invokeEmbeddings) {
  if (!reviewJobsEnabled()) return;
  if (![tenantId, appId].every(x => /^[a-f\d]{24}$/i.test(x))) throw new AIError('AI_INVALID_INPUT');
  tenantId = tenantId.toLowerCase(); appId = appId.toLowerCase();
  const owner = await UserModel.findOne({ _id: tenantId, 'apps._id': appId });
  if (!owner) return;
  if (customerClassification() && Date.now() + 25000 < deadlineAt) {
    try {
      const plan = await classificationPlan(owner.uid, tenantId, appId);
      await processLeasedJobs(tenantId, appId, deadlineAt, plan, embed);
    } catch (error) {
      await record({ user: tenantId, appId }, 'CLASSIFICATION_SKIPPED',
        { reason: error instanceof AIError ? error.code : 'AI_PERSISTENCE_FAILED' });
    }
  }
  if (automaticIndexing() && !ownerEnabled(owner.uid)) {
    return withCustomerIndexing(owner.uid, tenantId, appId, () =>
      processLeasedJobs(tenantId, appId, deadlineAt, undefined, embed));
  }
  if (!ownerEnabled(owner.uid) && !indexingEnabled(tenantId, appId)) return;
  return processLeasedJobs(tenantId, appId, deadlineAt, undefined, embed);
}

async function processLeasedJobs(tenantId: string, appId: string, deadlineAt: number,
  plan: ClassificationPlan | undefined, embed: typeof invokeEmbeddings) {
  const id = hash('app-worker', tenantId, appId);
  const token = randomUUID(), now = new Date();
  let acquired: any;
  try {
    acquired = await AIPipelineControlModel.findOneAndUpdate({ _id: id,
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] }, {
      $set: { leaseToken: token, leaseUntil: new Date(now.getTime() + 300000) },
    }, { upsert: true, new: true });
  } catch (error) { if ((error as { code?: number }).code === 11000) return; throw error; }
  if (!acquired) return;
  try { await runAppJobs(tenantId, appId, Math.min(deadlineAt, Date.now() + 270000), plan, embed); }
  finally {
    await AIPipelineControlModel.updateOne({ _id: id, leaseToken: token }, {
      $set: { leaseUntil: new Date(0) }, $unset: { leaseToken: 1 },
    }).catch(() => console.warn('review_worker_release_failed'));
  }
}

async function runAppJobs(tenantId: string, appId: string, deadlineAt: number,
  plan?: ClassificationPlan, embed = invokeEmbeddings) {
  if (!reviewJobsEnabled()) return;
  const owner = await UserModel.findOne({ _id: tenantId, 'apps._id': appId });
  if (!owner || (plan ? plan.uid !== owner.uid : !ownerEnabled(owner.uid) && !indexingEnabled(tenantId,appId))) return;
  // Durable enqueue intent is written with canonical content. Repair a crash or
  // queue outage between review persistence and job creation, without store calls.
  const automatic = indexingScope(tenantId, appId);
  if (automatic && automatic.uid !== owner.uid) return;
  if (plan) {
    const month = new Date().toISOString().slice(0, 7);
    const exhausted = await AIUsageModel.exists({ _id: 'review-classification:' + tenantId + ':' + month,
      $or: [{ requests: { $gte: plan.requests } }, { tokens: { $gte: plan.tokens } }] });
    // Pick up previously embedded reviews as well as newly discovered historical ones.
    const pending = await ReviewModel.find({ user: tenantId, appId, analysisStatus: 'pending',
      ...(exhausted && { analysisErrorCode: { $ne: 'AI_QUOTA_EXCEEDED' } }),
      contentHash: { $exists: true } }).sort({ createdAt: -1 }).limit(plan.batchSize);
    for (const review of pending) {
      if (exhausted) {
        const changed = await ReviewModel.updateOne({ _id: review._id, user: tenantId, appId,
          contentHash: review.contentHash, analysisStatus: 'pending', analysisErrorCode: { $ne: 'AI_QUOTA_EXCEEDED' } },
          { $set: { analysisErrorCode: 'AI_QUOTA_EXCEEDED' } });
        if (changed.modifiedCount) await record(notificationScope(review), 'CLASSIFICATION_DEFERRED', { reason: 'AI_QUOTA_EXCEEDED' });
        continue;
      }
      if ((await queueClassification(review))?.upsertedCount) await record(notificationScope(review), 'CLASSIFICATION_QUEUED');
    }
    if (exhausted) return;
  } else {
    const backlog = automatic && await AIJobModel.exists({ tenantId, appId, kind: 'embedding',
      state: { $in: ['pending', 'deferred', 'leased', 'calling'] } });
    const awaiting = backlog ? [] : await ReviewModel.find({ user: tenantId, appId, aiQueuePending: true }).sort({ _id: 1 }).limit(automatic ? 32 : 100);
    if (automatic && awaiting.length) await ensureStorageBudget(0.8, awaiting.length);
    for (const review of awaiting) {
      if (Date.now() + 25000 > deadlineAt) return;
      if (await enqueueReviewJobs(review, owner.uid)) await ReviewModel.updateOne({ _id: review._id, user: tenantId,
        appId, contentHash: review.contentHash }, { $set: { aiQueuePending: false } });
    }
    if (automatic && !backlog && awaiting.length === 0 && Date.now() + 40000 < deadlineAt) {
      await backfillReviewPage(tenantId, appId, deadlineAt);
    }
  }
  await recoverExpiredJobs(tenantId, appId);
  // Reconcile results committed before a crash. Never replay an uncertain call.
  const uncertain = await AIJobModel.find({ tenantId, appId, state: 'uncertain' }).limit(32);
  for (const job of uncertain) {
    const review = await ReviewModel.findOne({ _id: job.reviewId, user: tenantId, appId });
    const exists = job.kind === 'embedding' ? await AIEvidenceModel.exists({ _id: job._id, tenantId, appId })
      : review?.analysisStatus === 'classified' && review.analysisContentHash === job.inputHash;
    if (exists) await AIJobModel.updateOne({ _id: job._id, tenantId, appId, state: 'uncertain' }, { $set: { state: 'done', updatedAt: new Date() } });
  }
  for (const kind of ['classification', 'embedding'] as const) {
    if (plan && kind !== 'classification') continue;
    if (!plan && kind === 'classification' && (customerClassification() || !ownerEnabled(owner.uid))) continue;
    if (Date.now() + 25000 > deadlineAt) return;
    if (kind === 'classification' && process.env.AI_CLASSIFICATION_ENABLED !== 'true') continue;
    if (kind === 'embedding' && process.env.AI_EMBEDDINGS_ENABLED !== 'true') continue;
    const batch: { job: any; review: any; input?: ReturnType<typeof embeddingInput> }[] = [];
    let bound = 0;
    const seenInputs = new Set<string>();
    for (let i = 0; i < (kind === 'embedding' ? 32 : (plan?.batchSize ?? 10)); i++) {
      const job = await claimReviewJob(tenantId, appId, kind);
      if (!job) break;
      try {
        const current = await currentReview(job, tenantId, appId, plan);
        if (!current) { await transitionJob(job, 'leased', 'obsolete'); continue; }
        const { review } = current;
        if (kind === 'classification' && review.analysisStatus === 'classified' && review.analysisContentHash === job.inputHash) {
          await transitionJob(job, 'leased', 'done'); continue;
        }
        if (kind === 'classification') {
          const inputs = validateInputs([...batch.map(item => item.review), review].map(item =>
            ({ id: String(item._id), text: item.comment })));
          if (plan && inputBound(inputs) > classificationConfig(owner.uid, plan).maxInputTokens) {
            if (!batch.length) throw new AIError('AI_INVALID_INPUT');
            await transitionJob(job, 'leased', 'pending', { availableAt: new Date() });
            break;
          }
        }
        if (kind === 'embedding' && await AIEvidenceModel.exists({ _id: job._id, tenantId, appId })) {
          await AIEvidenceModel.updateOne({ _id: job._id, tenantId, appId }, { $set: evidenceMetadata(review) });
          await transitionJob(job, 'leased', 'done'); continue;
        }
        const input = kind === 'embedding' ? embeddingInput(review.comment) : undefined;
        if (input) {
          const cached = await AIEvidenceModel.findOne({ tenantId, appId, profileId: PROFILE_ID, inputHash: input.inputHash }).select('+vector');
          if (cached?.vector?.length === 512 && cached.vector.every(Number.isFinite) && cached.vector.some(x => x !== 0)) {
            await ensureStorageBudget(0.8, 1);
            await claimPipelineSlot('evidence', job._id);
            await saveEvidence(job, review, cached.vector);
            await transitionJob(job, 'leased', 'done'); continue;
          }
        }
        const additional = input && !seenInputs.has(input.inputHash) ? input.tokenBound : 0;
        if (input && bound + additional > 25000) {
          await transitionJob(job, 'leased', 'pending', { availableAt: new Date() }); break;
        }
        bound += additional;
        if (input) seenInputs.add(input.inputHash);
        batch.push({ job, review, input });
      } catch (error) {
        const code = error instanceof AIError ? safeAIError(error) : 'AI_USAGE_UNAVAILABLE';
        await transitionJob(job, 'leased', analysisFailureStatus(code), { errorCode: code, availableAt: new Date(Date.now() + 2 * 3600000) });
        if (kind === 'classification') await record({ user: tenantId, appId, reviewId: job.reviewId },
          'CLASSIFICATION_SKIPPED', { reason: code });
        if (kind === 'classification' && code === 'AI_INVALID_INPUT') {
          await ReviewModel.updateOne({ _id: job.reviewId, user: tenantId, appId, contentHash: job.inputHash }, {
            $set: { analysisStatus: 'failed', analysisErrorCode: code },
          }).catch(() => console.warn('review_status_write_failed'));
        }
      }
    }
    if (!batch.length) continue;
    const completed = new Set<object>();
    const context = { tenantId, actorUid: owner.uid, appIds: [appId], deadlineAt: Math.min(deadlineAt, Date.now() + 270000) };
    let calling = false;
    let reservation: Awaited<ReturnType<typeof reserveUsage>> | undefined;
    try {
      // Re-read owner after claiming, not from any model/job-supplied identity.
      const fresh = await UserModel.findOne({ _id: tenantId, uid: owner.uid, 'apps._id': appId });
      if (!fresh || (!plan && !ownerEnabled(fresh.uid) && !(kind==='embedding' && indexingEnabled(tenantId,appId)))) throw new AIError('AI_DISABLED');
      if (kind === 'embedding') {
        if (automatic && (automatic.uid !== fresh.uid || !await eligibleScope(fresh.uid, tenantId, appId)))
          throw new AIError('AI_DISABLED');
        const config = embeddingConfig(fresh.uid,tenantId,appId);
        await ensureStorageBudget(0.8, batch.length);
        for (const item of batch) await claimPipelineSlot('evidence', item.job._id);
        reservation = await reserveUsage(context, config, { inputTokens: bound, outputTokens: 0 });
      } else {
        if (plan) {
          plan = await classificationPlan(fresh.uid, tenantId, appId);
          if (batch.length > plan.batchSize) throw new AIError('AI_DISABLED');
        }
        classificationConfig(fresh.uid, plan);
      }
      if (Date.now() + 25000 > deadlineAt) throw new AIError('AI_TIME_BUDGET');
      for (const { job } of batch) {
        if (!await transitionJob(job, 'leased', 'calling', reservation ? { reservationId: reservation.id } : {})) throw new Error('LEASE_LOST');
      }
      calling = true;
      if (kind === 'classification') {
        const results = await analyzeReviews(batch.map(({ review }) => ({ id: String(review._id), text: review.comment,
          appId, contentHash: reviewHash(review.comment) })), context, plan);
        for (const { job, review } of batch) {
          const updated = results.find(r => String(r._id) === String(review._id));
          if (await transitionJob(job, 'calling', updated ? 'done' : 'obsolete')) {
            if (!updated) await record(notificationScope(review), 'CLASSIFICATION_SKIPPED', { reason: 'OBSOLETE' });
            else {
              await record(notificationScope(updated), 'REVIEW_CLASSIFIED', { runId: updated.notificationRunId,
                sentiment: updated.sentiment, category: updated.quest, priority: updated.priority });
              await AIEvidenceModel.updateMany({ tenantId, appId, sourceId: updated._id, sourceType: 'review',
                sourceContentHash: job.inputHash }, { $set: { category: updated.quest } })
                .catch(() => console.warn('review_metadata_update_failed'));
            }
          }
          completed.add(job);
        }
      } else {
        const unique = [...new Map(batch.map(item => [item.input!.inputHash, item.input!.text])).entries()];
        const response = await observeModelOperation(context, batch.length, { model: EMBEDDING_PROFILE.model },
          attempt => attempt(unique.length, 0, () => embed(unique.map(([, text]) => text))), 'review.embedding');
        await settleUsage(reservation!, response.usage);
        reservation = undefined;
        for (let i = 0; i < batch.length; i++) {
          const { job } = batch[i];
          const current = await currentReview(job, tenantId, appId, plan);
          const ownedLease = await AIJobModel.exists({ _id: job._id, tenantId, appId, state: 'calling',
            leaseToken: job.leaseToken, leaseUntil: { $gt: new Date() } });
          if (!current || !ownedLease) { await transitionJob(job, 'calling', 'obsolete'); continue; }
          await saveEvidence(job, current.review, response.vectors[unique.findIndex(([key]) => key === job.inputHash)]);
          await transitionJob(job, 'calling', 'done');
        }
      }
    } catch (error) {
      if (reservation) {
        if (calling) await settleUsage(reservation).catch(() => undefined);
        else await cancelUsage(reservation).catch(() => undefined);
      }
      const code = error instanceof AIError ? safeAIError(error) : 'AI_PERSISTENCE_FAILED';
      // Usage-store failure can happen AFTER a billed call during settlement.
      // Only a proven zero-attempt classification failure may be retried here.
      const safeDefer = !calling || (kind === 'classification' && error instanceof AIError && error.providerAttempts === 0);
      for (const { job, review } of batch) {
        if (completed.has(job)) continue;
        if (kind === 'classification') {
          await record({ user: tenantId, appId, reviewId: job.reviewId }, safeDefer ? 'CLASSIFICATION_DEFERRED' : 'REVIEW_CLASSIFICATION_FAILED', { runId: review.notificationRunId, reason: code });
        }
        // Handle a partial leased -> calling transition before any provider call.
        for (const from of ['leased', 'calling']) await transitionJob(job, from, safeDefer ? 'deferred' : 'uncertain', {
          errorCode: code, availableAt: plan && code === 'AI_QUOTA_EXCEEDED'
            ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1))
            : new Date(Date.now() + 2 * 3600000),
        });
      }
      console.warn('review_job_failed', { kind, code, calls_may_have_started: calling });
    }
  }
}
