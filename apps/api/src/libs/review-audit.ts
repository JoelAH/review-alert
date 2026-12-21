import { AuditLogModel } from './models/audit-log';
import { ownerEnabled } from './jobs/review-jobs';

type Id = string | import('mongoose').Types.ObjectId;
type Scope = { user: Id; appId?: Id; reviewId?: Id };
type Event = 'SCRAPE_STARTED' | 'SCRAPE_COMPLETED' | 'SCRAPE_PARTIAL' | 'SCRAPE_FAILED' |
  'NOTIFICATION_DUE' | 'NOTIFICATION_SKIPPED' | 'NOTIFICATION_BLOCKED' | 'NOTIFICATION_ATTEMPT' |
  'NOTIFICATION_ACCEPTED' | 'NOTIFICATION_FAILED' | 'NOTIFICATION_UNKNOWN' |
  'REVIEW_CREATED' | 'REVIEW_UPDATED' | 'REVIEW_CLASSIFIED' | 'REVIEW_CLASSIFICATION_FAILED';
type Details = {
  runId?: string; attemptId?: string; trigger?: 'manual' | 'scheduled'; store?: string;
  received?: number; processed?: number; created?: number; updated?: number; skipped?: number;
  rating?: number; pages?: number; hasMore?: boolean; durationMs?: number; httpStatus?: number; reason?: string;
  sentiment?: string; category?: string; priority?: string;
};

// Audit failures must never trigger a scraper retry or a second email.
export async function record(scope: Scope, event: Event, meta: Details = {}) {
  const error = event.endsWith('_FAILED') || event === 'NOTIFICATION_UNKNOWN' || event === 'NOTIFICATION_BLOCKED';
  try {
    await AuditLogModel.create({ ...scope, event,
      ...(/^(SCRAPE|NOTIFICATION)_/.test(event) && { expiresAt: new Date(Date.now() + 30 * 86400000) }),
      status: error ? 'ERROR' : 'SUCCESS',
      ...(error && meta.reason ? { message: meta.reason } : {}), meta });
  } catch {
    console.warn('review_audit_write_failed', { event, runId: meta.runId, attemptId: meta.attemptId });
  }
}

export function notificationScope(review: any) {
  return { user: review.user, appId: review.appId, reviewId: review._id };
}

export async function recordDecision(review: any, uid: string | undefined, scheduled: boolean, runId: string) {
  const scope = notificationScope(review);
  if (!review.aiNotifyPending) {
    return record(scope, 'NOTIFICATION_SKIPPED', { runId, reason: scheduled ? 'OLDER_THAN_24H' : 'MANUAL_IMPORT' });
  }
  await record(scope, 'NOTIFICATION_DUE', { runId });
  const reason = process.env.AI_CLASSIFICATION_ENABLED !== 'true' ? 'CLASSIFICATION_DISABLED'
    : !uid || !ownerEnabled(uid) ? 'CLASSIFICATION_NOT_ENABLED_FOR_ACCOUNT' : undefined;
  if (reason) await record(scope, 'NOTIFICATION_BLOCKED', { runId, reason });
}
