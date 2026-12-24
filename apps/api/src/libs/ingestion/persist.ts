import { ChromeCollectionError } from './chrome-reviews';
import { randomUUID } from 'node:crypto';
import { record, recordDecision } from '../review-audit';
import { Types } from 'mongoose';
import { ReviewModel } from '../models/review';
import { ReviewSourceModel, ReviewIngestionModel, AIEvidenceModel } from '../models/review-pipeline';
import { ReviewOwner, SourceReview, SourceReviewSchema, hash, reviewHash, sourceIdentity } from './identity';
import { collectReviews } from './collect';
import { enqueueReviewJobs } from '../jobs/review-jobs';

export async function persistSourceReview(owner: ReviewOwner, input: SourceReview, runId?: string) {
  if (![owner.tenantId, owner.appId].every(id => /^[a-f\d]{24}$/i.test(id))) throw new Error('REVIEW_OWNER');
  const review = SourceReviewSchema.parse(input);
  const key = sourceIdentity(owner, review);
  const scope = { user: new Types.ObjectId(owner.tenantId), appId: new Types.ObjectId(owner.appId) };
  let source = await ReviewSourceModel.findOne({ _id: key, tenantId: owner.tenantId, appId: owner.appId });
  if (!source) {
    // Adopt an exact legacy match without changing its ID or deleting historical
    // duplicates. The registry's atomic _id upsert chooses one canonical ID.
    const legacy = await ReviewModel.findOne({ ...scope, sourceKey: { $exists: false }, name: review.name,
      date: review.date, comment: review.comment }).sort({ createdAt: 1, _id: 1 });
    try {
      source = await ReviewSourceModel.findOneAndUpdate({ _id: key, tenantId: owner.tenantId, appId: owner.appId }, {
        $setOnInsert: { tenantId: owner.tenantId, appId: owner.appId, reviewId: legacy?._id || new Types.ObjectId(),
          store: owner.store, externalAppId: owner.externalAppId, createdAt: new Date() },
      }, { upsert: true, new: true });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      source = await ReviewSourceModel.findOne({ _id: key, tenantId: owner.tenantId, appId: owner.appId });
    }
  }
  if (!source) throw new Error('REVIEW_SOURCE_CONFLICT');
  const contentHash = reviewHash(review.comment);
  const fields = { name: review.name, comment: review.comment, date: review.date, rating: review.rating,
    sourceKey: key, sourceStore: owner.store, sourceIdentityKind: review.sourceReviewId ? 'platform' : 'fallback',
    sourceReviewId: review.sourceReviewId, sourceUrl: review.sourceUrl, sourceUpdatedAt: review.sourceUpdatedAt,
    appVersion: review.appVersion, contentHash };
  for (let retry = 0; retry < 3; retry++) {
    const existing = await ReviewModel.findOne({ _id: source.reviewId, ...scope });
    if (existing?.sourceKey && existing.sourceKey !== key) {
      // Two distinct platform IDs can match one legacy reviewer/date/text row.
      // Preserve the first adoption; atomically give the other source its own ID.
      source = await ReviewSourceModel.findOneAndUpdate({ _id: key, tenantId: owner.tenantId, appId: owner.appId,
        reviewId: existing._id }, { $set: { reviewId: new Types.ObjectId() } }, { new: true }) ||
        await ReviewSourceModel.findOne({ _id: key, tenantId: owner.tenantId, appId: owner.appId });
      if (!source) throw new Error('REVIEW_SOURCE_CONFLICT');
      continue;
    }
    if (existing?.sourceUpdatedAt && review.sourceUpdatedAt && existing.sourceUpdatedAt > review.sourceUpdatedAt) {
      return { review: existing, changed: false, created: false };
    }
    if (existing?.sourceKey === key && Object.entries(fields).every(([field, value]) => value === undefined ||
      (value instanceof Date ? existing[field]?.getTime?.() === value.getTime() : existing[field] === value))) {
      return { review: existing, changed: false, created: false };
    }
    const previousHash = existing ? reviewHash(existing.comment) : undefined;
    const changed = !existing || previousHash !== contentHash;
    const legacyClassified = existing && !changed && !existing.analysisStatus && !!existing.sentiment;
    try {
      const inserted = !existing ? await ReviewModel.findOneAndUpdate({ _id: source.reviewId, ...scope }, {
        $setOnInsert: { ...fields, ...scope, analysisStatus: 'pending', aiQueuePending: true,
          ...(owner.notifyOwner && runId ? { notificationRunId: runId } : {}),
          aiNotifyPending: !!owner.notifyOwner && review.date.getTime() >= Date.now() - 86400000,
          createdAt: new Date(), updatedAt: new Date() },
      }, { upsert: true, new: true, runValidators: true, includeResultMetadata: true }) : undefined;
      const saved = inserted ? inserted.value : await ReviewModel.findOneAndUpdate({
        _id: existing._id, ...scope, comment: existing.comment, updatedAt: existing.updatedAt,
        ...(existing.sourceKey ? { sourceKey: key } : { sourceKey: { $exists: false } }),
      }, {
        $set: { ...fields, updatedAt: new Date(), ...(changed ? { analysisStatus: 'pending' } : {}),
          ...(changed || !existing.sourceKey ? { aiQueuePending: true } : {}),
          ...(legacyClassified ? { analysisStatus: 'classified', analysisContentHash: contentHash } : {}) },
        ...(changed ? { $unset: { sentiment: 1, quest: 1, priority: 1, summary: 1, analysisContentHash: 1, analysisErrorCode: 1 } } : {}),
      }, { new: true, runValidators: true });
      if (!saved) continue;
      // A simultaneous insert may have won; decide from the returned canonical
      // hash/status, not from an assumed successful insert.
      if (saved.contentHash !== contentHash) continue;
      const actuallyChanged = existing ? changed : !inserted.lastErrorObject?.updatedExisting;
      if (actuallyChanged) await AIEvidenceModel.updateMany({ tenantId: owner.tenantId, appId: owner.appId,
        sourceId: saved._id, sourceContentHash: { $ne: contentHash }, status: 'ready' }, { $set: { status: 'stale' } });
      else await AIEvidenceModel.updateMany({ tenantId: owner.tenantId, appId: owner.appId, sourceId: saved._id,
        sourceContentHash: contentHash }, { $set: { rating: review.rating, reviewDate: review.date,
          sourceUrl: review.sourceUrl, appVersion: review.appVersion, updatedAt: new Date() } });
      return { review: saved, changed: actuallyChanged, created: !existing && actuallyChanged };
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  throw new Error('REVIEW_WRITE_CONFLICT');
}

export async function ingestApp(owner: ReviewOwner, deadlineAt?: number) {
  const runId = randomUUID();
  const started = Date.now();
  const scope = { user: owner.tenantId, appId: owner.appId };
  const meta = { runId, trigger: owner.notifyOwner ? 'scheduled' as const : 'manual' as const, store: owner.store };
  await record(scope, 'SCRAPE_STARTED', meta);
  const counts = { processed: 0, created: 0, updated: 0 };
  try {
    const result = await collectAndPersist(owner, runId, counts, deadlineAt);
    const { page, complete } = result;
    await record(scope, !complete || page.skipped || page.hasMore ? 'SCRAPE_PARTIAL' : 'SCRAPE_COMPLETED', {
      ...meta, ...counts, received: page.received, skipped: page.skipped, pages: page.pages, hasMore: page.hasMore,
      durationMs: Date.now() - started, reason: !complete ? 'DEADLINE' : page.skipped ? 'INVALID_ROWS' : page.hasMore ? 'MORE_PAGES' : undefined,
    });
    return { changes: result.changes, createdIds: result.createdIds, coverage: result.coverage };
  } catch (error) {
    await record(scope, 'SCRAPE_FAILED', { ...meta, ...counts, durationMs: Date.now() - started,
      ...(error instanceof ChromeCollectionError
        ? { reason: error.reason, httpStatus: error.httpStatus, received: error.received }
        : { reason: error instanceof Error && error.message === 'COLLECTION_FAILED' ? 'COLLECTION_FAILED' : 'PROCESSING_FAILED' }) });
    throw error;
  }
}

async function collectAndPersist(owner: ReviewOwner, runId: string,
  counts: { processed: number; created: number; updated: number }, deadlineAt?: number) {
  let page: Awaited<ReturnType<typeof collectReviews>>;
  try { page = await collectReviews(owner.store, owner.externalAppId); }
  catch (error) {
    const failure = error instanceof ChromeCollectionError ? error : new Error('COLLECTION_FAILED');
    await ReviewIngestionModel.updateOne({ _id: hash('ingestion', owner.tenantId, owner.appId) }, {
      $set: { tenantId: owner.tenantId, appId: owner.appId, checkedAt: new Date(), status: 'failed', errorCode: failure instanceof ChromeCollectionError ? failure.reason : 'COLLECTION_FAILED', hasMore: true },
      $unset: { nextCursor: 1 },
    }, { upsert: true }).catch(() => console.warn('ingestion_coverage_write_failed'));
    throw failure;
  }
  const changes: any[] = [];
  const createdIds: string[] = [];
  let accepted = 0;
  for (const review of page.reviews) {
    if (deadlineAt && Date.now() + 4000 > deadlineAt) break;
    const result = await persistSourceReview(owner, review, runId);
    accepted++;
    counts.processed++;
    if (result.created) {
      counts.created++;
      await recordDecision(result.review, owner.actorUid, !!owner.notifyOwner, runId);
    } else if (result.changed) counts.updated++;
    if (result.changed) changes.push(result.review);
    if (result.created) createdIds.push(String(result.review._id));
    // Also repairs an enqueue interrupted after the canonical write. Failures of
    // optional AI work never discard a collected review.
    if (owner.actorUid) {
      try {
        if (await enqueueReviewJobs(result.review, owner.actorUid)) await ReviewModel.updateOne({ _id: result.review._id,
          user: owner.tenantId, appId: owner.appId, contentHash: result.review.contentHash }, { $set: { aiQueuePending: false } });
      }
      catch { console.warn('review_enqueue_failed'); }
    }
  }
  const complete = accepted === page.reviews.length;
  await ReviewIngestionModel.updateOne({ _id: hash('ingestion', owner.tenantId, owner.appId) }, { $set: {
    tenantId: owner.tenantId, appId: owner.appId, checkedAt: new Date(), pages: page.pages,
    received: page.received, accepted, changed: changes.length, skipped: page.skipped,
    hasMore: page.hasMore || !complete, nextCursor: complete ? page.nextCursor : undefined,
    status: complete && !page.skipped && !page.hasMore ? 'complete-page' : 'partial',
  }, $unset: { errorCode: 1 } }, { upsert: true });
  return { page, complete, changes, createdIds, coverage: { accepted, hasMore: page.hasMore || !complete } };
}
