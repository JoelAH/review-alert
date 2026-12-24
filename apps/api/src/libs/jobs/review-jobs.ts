import { indexingEnabled } from '../ai/embeddings';
import { randomUUID } from 'node:crypto';
import { AIJobModel, AIEvidenceModel, AIPipelineControlModel } from '../models/review-pipeline';
import { embeddingInput, hash, PROFILE_ID, reviewHash } from '../ingestion/identity';
import { AIError } from '../ai/errors';
import { ReviewModel } from '../models/review';
export const LEASE_MS = 300000;
export const reviewJobsEnabled = () => process.env.AI_REVIEW_JOBS_ENABLED === 'true';
export function ownerEnabled(uid: string) {
  return (process.env.AI_OWNER_UIDS || '').split(',').map(x => x.trim()).includes(uid);
}

// Conservative lifetime pilot ceilings; slots are not automatically refunded.
// An operator can reconcile them later after controlled deletion/migration.
export async function claimPipelineSlot(kind: 'jobs' | 'evidence', id: string) {
  const key = `s_${id}`;
  try { await AIPipelineControlModel.updateOne({ _id: kind }, { $setOnInsert: { used: 0, slots: {} } }, { upsert: true }); }
  catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  if (await AIPipelineControlModel.exists({ _id: kind, [`slots.${key}`]: true })) return;
  const won = await AIPipelineControlModel.findOneAndUpdate({ _id: kind, used: { $lt: kind === 'jobs' ? 10000 : 5000 },
    [`slots.${key}`]: { $exists: false } }, { $inc: { used: 1 }, $set: { [`slots.${key}`]: true } });
  if (!won && !await AIPipelineControlModel.exists({ _id: kind, [`slots.${key}`]: true })) throw new AIError('AI_CAPACITY_LIMIT');
}

export async function enqueueReviewJobs(review: any, actorUid: string) {
  if (!reviewJobsEnabled() || (!ownerEnabled(actorUid) && !indexingEnabled(String(review.user),String(review.appId)))) return false;
  if (review.contentHash !== reviewHash(review.comment)) {
    const current = await ReviewModel.findOneAndUpdate({ _id: review._id, user: review.user, appId: review.appId,
      comment: review.comment }, { $set: { contentHash: reviewHash(review.comment) } }, { new: true });
    if (!current) return false;
    review = current;
  }
  const scope = { tenantId: review.user, appId: review.appId, reviewId: review._id };
  const sourceContentHash = reviewHash(review.comment);
  const classified = (review.analysisStatus === 'classified' || (!review.analysisStatus && !!review.sentiment)) &&
    (!review.analysisContentHash || review.analysisContentHash === sourceContentHash);
  if (!classified && ownerEnabled(actorUid)) await enqueue({ ...scope, kind: 'classification', profileId: 'classification-v1',
    inputHash: sourceContentHash, sourceContentHash, notifyOwner: review.aiNotifyPending === true });
  if (process.env.AI_EMBEDDINGS_ENABLED !== 'true') return true;
  let input: ReturnType<typeof embeddingInput>;
  try { input = embeddingInput(review.comment); }
  catch {
    await enqueue({ ...scope, kind: 'embedding', profileId: PROFILE_ID, inputHash: hash('invalid', sourceContentHash),
      sourceContentHash, state: 'failed', errorCode: 'AI_INVALID_INPUT' });
    return true;
  }
  const id = hash('embedding', String(review.user), String(review.appId), String(review._id), PROFILE_ID, input.inputHash);
  const existing = await AIEvidenceModel.findOne({ _id: id, tenantId: review.user, appId: review.appId, inputHash: input.inputHash });
  if (existing) {
    await AIEvidenceModel.updateOne({ _id: id, tenantId: review.user, appId: review.appId }, { $set: evidenceMetadata(review) });
    return true;
  }
  await enqueue({ ...scope, kind: 'embedding', profileId: PROFILE_ID, inputHash: input.inputHash, sourceContentHash }, id);
  return true;
}

export async function queueClassification(review: any) {
  const inputHash = reviewHash(review.comment);
  if (review.contentHash !== inputHash) throw new AIError('AI_INVALID_INPUT');
  return enqueue({ tenantId: review.user, appId: review.appId, reviewId: review._id,
    kind: 'classification', profileId: 'classification-v1', inputHash, sourceContentHash: inputHash });
}

async function enqueue(fields: any, id = hash(fields.kind, String(fields.tenantId), String(fields.appId), String(fields.reviewId), fields.profileId, fields.inputHash)) {
  await claimPipelineSlot('jobs', id);
  try { return await AIJobModel.updateOne({ _id: id, tenantId: fields.tenantId, appId: fields.appId }, {
    $setOnInsert: { ...fields, state: fields.state || 'pending', attempts: 0, createdAt: new Date(), updatedAt: new Date(), availableAt: new Date() },
  }, { upsert: true }); } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
}

export function evidenceMetadata(review: any) {
  return { sourceContentHash: reviewHash(review.comment), rating: review.rating, category: review.quest,
    reviewDate: review.date, appVersion: review.appVersion, sourceStore: review.sourceStore,
    sourceUrl: review.sourceUrl, sourceReviewId: review.sourceReviewId, status: 'ready', updatedAt: new Date() };
}

// Consume the creation notification once, before external delivery. A crash may
// lose an email, but retries/edits must not repeatedly notify the owner.
export async function consumeReviewNotification(tenantId: string, appId: string, review: any) {
  return ReviewModel.findOneAndUpdate({ _id: review._id, user: tenantId, appId, aiNotifyPending: true,
    ...(review.analysisContentHash ? { analysisContentHash: review.analysisContentHash } : {}),
  }, { $set: { aiNotifyPending: false } }, { new: true });
}

export async function recoverExpiredJobs(tenantId: string, appId: string) {
  const scope = { tenantId, appId, leaseUntil: { $lte: new Date() } };
  await AIJobModel.updateMany({ ...scope, state: 'leased' }, { $set: { state: 'pending', availableAt: new Date() },
    $unset: { leaseToken: 1, leaseUntil: 1 } });
  // Once a call may have started, automatic replay could bill twice. Hold it for
  // reconciliation; a later worker can still complete it from persisted results.
  await AIJobModel.updateMany({ ...scope, state: 'calling' }, { $set: { state: 'uncertain', errorCode: 'LEASE_EXPIRED_AFTER_CALL' },
    $unset: { leaseToken: 1 } });
}

export async function claimReviewJob(tenantId: string, appId: string, kind: 'classification' | 'embedding') {
  const now = new Date();
  return AIJobModel.findOneAndUpdate({ tenantId, appId, kind, state: { $in: ['pending', 'deferred'] }, availableAt: { $lte: now } }, {
    $set: { state: 'leased', leaseToken: randomUUID(), leaseUntil: new Date(now.getTime() + LEASE_MS), updatedAt: now },
  }, { sort: { createdAt: 1, _id: 1 }, new: true });
}

export async function transitionJob(job: any, from: string, state: string, fields: Record<string, unknown> = {}) {
  const result = await AIJobModel.updateOne({ _id: job._id, tenantId: job.tenantId, appId: job.appId,
    state: from, leaseToken: job.leaseToken, leaseUntil: { $gt: new Date() } }, {
    $set: { state, ...fields, updatedAt: new Date() },
    ...(state === 'calling' ? { $inc: { attempts: 1 } } : {}),
  });
  return result.modifiedCount === 1;
}
