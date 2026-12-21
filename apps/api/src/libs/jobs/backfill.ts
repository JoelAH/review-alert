import { indexingEnabled } from '../ai/embeddings';
import { randomUUID } from 'node:crypto';
import { AIBackfillModel } from '../models/review-pipeline';
import { UserModel } from '../models/user';
import { ReviewModel } from '../models/review';
import { PROFILE_ID, hash } from '../ingestion/identity';
import { enqueueReviewJobs, reviewJobsEnabled, ownerEnabled } from './review-jobs';
import { ensureStorageBudget } from './storage-budget';

// One bounded page per call. No embeddings or model calls run in the backfiller.
export async function backfillReviewPage(tenantId: string, appId: string, deadlineAt?: number) {
  if (![tenantId, appId].every(x => /^[a-f\d]{24}$/i.test(x)) || !reviewJobsEnabled() || process.env.AI_EMBEDDINGS_ENABLED !== 'true') throw new Error('BACKFILL_CONFIGURATION');
  tenantId = tenantId.toLowerCase(); appId = appId.toLowerCase();
  const owner = await UserModel.findOne({ _id: tenantId, 'apps._id': appId });
  if (!owner || (!ownerEnabled(owner.uid) && !indexingEnabled(tenantId,appId))) throw new Error('BACKFILL_ACCESS_DENIED');
  const id = hash('review-backfill-v1', tenantId, appId, PROFILE_ID);
  if (deadlineAt && await AIBackfillModel.exists({ _id: id, tenantId, appId, state: 'done' }))
    return { acquired: false, enqueuedPage: 0 };
  await ensureStorageBudget(0.7);
  try { await AIBackfillModel.updateOne({ _id: id, tenantId, appId }, { $setOnInsert: {
    tenantId, appId, profileId: PROFILE_ID, state: 'pending', upperBound: new Date(), scanned: 0,
  } }, { upsert: true }); } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  const now = new Date();
  const token = randomUUID();
  const cursor = await AIBackfillModel.findOneAndUpdate({ _id: id, tenantId, appId, state: { $ne: 'done' },
    $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] }, {
    $set: { leaseToken: token, leaseUntil: new Date(now.getTime() + 300000), updatedAt: now },
  }, { new: true });
  if (!cursor) return { acquired: false, enqueuedPage: 0 };
  const pageSize = deadlineAt ? 32 : 100;
  const rows = await ReviewModel.find({ user: tenantId, appId, date: { $lte: cursor.upperBound },
    ...(cursor.cursorId ? { $or: [{ date: { $lt: cursor.cursorDate } }, { date: cursor.cursorDate, _id: { $lt: cursor.cursorId } }] } : {}),
  }).sort({ date: -1, _id: -1 }).limit(pageSize);
  for (const review of rows) {
    // Leave the cursor unchanged on interruption. The lease expires and job IDs deduplicate replay.
    if (deadlineAt && Date.now() + 25000 > deadlineAt) throw new Error('BACKFILL_DEADLINE');
    const owned = await AIBackfillModel.exists({ _id: id, tenantId, appId, leaseToken: token, leaseUntil: { $gt: new Date() } });
    if (!owned) throw new Error('BACKFILL_LEASE_LOST');
    if (!await enqueueReviewJobs(review, owner.uid)) throw new Error('BACKFILL_ACCESS_DENIED');
  }
  const last = rows[rows.length - 1];
  // A crash before this write repeats this page, but deterministic job IDs and
  // existing evidence make replay safe. New reviews are outside the snapshot.
  await AIBackfillModel.updateOne({ _id: id, tenantId, appId, leaseToken: token, leaseUntil: { $gt: new Date() } }, {
    $set: { ...(last ? { cursorDate: last.date, cursorId: last._id } : {}), state: rows.length < pageSize ? 'done' : 'pending', updatedAt: new Date() },
    $inc: { scanned: rows.length }, $unset: { leaseToken: 1, leaseUntil: 1 },
  });
  return { acquired: true, enqueuedPage: rows.length };
}
