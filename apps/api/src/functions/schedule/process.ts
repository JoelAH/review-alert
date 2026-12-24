import { isPro } from '@libs/jobs/indexing-policy';
import { UserModel } from '@libs/models/user';
import { SubscriptionModel } from '@libs/models/subscription';
import { randomUUID } from 'node:crypto';
import { record, notificationScope } from '@libs/review-audit';
import { analyzeReviews, CollectedReview } from '@libs/services/review-analysis';
import { safeAIError } from '@libs/ai/errors';
import { ingestApp } from '@libs/ingestion/persist';
import { ownerEnabled, reviewJobsEnabled, consumeReviewNotification } from '@libs/jobs/review-jobs';
import { processAppJobs } from '@libs/jobs/review-worker';

const EMAIL_URL = process.env.EMAIL_URL;
const EMAIL_API_KEY = process.env.EMAIL_API_KEY;

async function notifyClassified(review: any, owner: any) {
    const scope = { user: owner._id, reviewId: review._id, appId: review.appId };
    const meta = { runId: review.notificationRunId, attemptId: randomUUID() };
    await record(scope, 'REVIEW_CLASSIFIED', { runId: meta.runId,
        sentiment: review.sentiment, category: review.quest, priority: review.priority });
    if (!EMAIL_URL || !EMAIL_API_KEY || !owner.email) {
        await record(scope, 'NOTIFICATION_BLOCKED', { ...meta, reason: 'EMAIL_CONFIGURATION' });
        return;
    }
    await record(scope, 'NOTIFICATION_ATTEMPT', meta);
    const started = Date.now();
    try {
        const response = await sendNotification(owner.email, { name: review.name, date: review.date, score: review.rating,
            text: review.comment, sentiment: review.sentiment, priority: review.priority, quest: review.quest });
        await record(scope, response.ok ? 'NOTIFICATION_ACCEPTED' : 'NOTIFICATION_FAILED', {
            ...meta, httpStatus: response.status, durationMs: Date.now() - started,
            reason: response.ok ? undefined : 'EMAIL_HTTP_ERROR',
        });
    } catch {
        await record(scope, 'NOTIFICATION_UNKNOWN', { ...meta, reason: 'NO_RESPONSE', durationMs: Date.now() - started });
    }
}

export async function processApps(deadlineAt = Date.now() + 890000): Promise<void> {
    let firstFailure: unknown;
    const users = await UserModel.find({});
    for (const user of users) {
        if (Date.now() + 15000 > deadlineAt) break;
        const subscription = await SubscriptionModel.findOne({ uid: user.uid });
        const apps = isPro(subscription) ? user.apps.slice(0, 50) : user.apps.slice(0, 1);
        const changes: CollectedReview[] = [];
        const notificationIds = new Map<string, { appId: string; runId?: string }>();
        for (const app of apps) {
            if (Date.now() + 15000 > deadlineAt) break;
            let result: Awaited<ReturnType<typeof ingestApp>>;
            try {
                result = await ingestApp({ tenantId: String(user._id), appId: String(app._id),
                    actorUid: user.uid, store: app.store, externalAppId: app.appId, notifyOwner: true }, deadlineAt);
            } catch (error) {
                // ingestApp audits this failure. Give other apps their turn before reporting it.
                firstFailure ??= error;
                continue;
            }
            for (const review of result.changes) {
                changes.push({ id: String(review._id), text: review.comment, appId: String(app._id), contentHash: review.contentHash });
                if (result.createdIds.includes(String(review._id)) && new Date(review.date).getTime() >= Date.now() - 86400000) notificationIds.set(String(review._id), { appId: String(app._id), runId: review.notificationRunId });
                await record({ user: user._id, reviewId: review._id, appId: app._id },
                    result.createdIds.includes(String(review._id)) ? 'REVIEW_CREATED' : 'REVIEW_UPDATED', { store: app.store, rating: review.rating });
            }
        }
        if (reviewJobsEnabled()) {
            // Manual collection has always authorized all owned apps. Drain its
            // jobs too, while scheduled collection retains its Free/Pro boundary.
            for (const app of user.apps) {
                if (Date.now() + 25000 > deadlineAt) break;
                try {
                    await processAppJobs(String(user._id), String(app._id), deadlineAt, notifyClassified);
                } catch (error) {
                    console.warn('review_jobs_paused', { code: safeAIError(error) });
                }
            }
            continue;
        }
        let blockedReason = 'OBSOLETE';
        try {
            for (let offset = 0; offset < changes.length; offset += 100) {
                const analyzed = await analyzeReviews(changes.slice(offset, offset + 100), {
                    tenantId: String(user._id), actorUid: user.uid, appIds: apps.map(app => String(app._id)), deadlineAt,
                });
                for (const review of analyzed) {
                    const eligible = await consumeReviewNotification(String(user._id), String(review.appId), review);
                    if (eligible && notificationIds.has(String(review._id))) await notifyClassified(review, user);
                    else if (notificationIds.has(String(review._id))) await record(notificationScope(review),
                        'NOTIFICATION_SKIPPED', { runId: review.notificationRunId, reason: 'NOT_PENDING' });
                    notificationIds.delete(String(review._id));
                }
            }
        } catch (error) {
            const code = safeAIError(error);
            blockedReason = code;
            console.error('review_analysis_failed', { code });
            await record({ user: user._id }, 'REVIEW_CLASSIFICATION_FAILED', { reason: code });
        }
        for (const [reviewId, pending] of notificationIds) {
            if (process.env.AI_CLASSIFICATION_ENABLED === 'true' && ownerEnabled(user.uid)) {
                await record({ user: user._id, appId: pending.appId, reviewId }, 'NOTIFICATION_BLOCKED',
                    { reason: blockedReason, runId: pending.runId });
            }
        }
    }
    if (firstFailure) throw firstFailure;
}

async function sendNotification(email: string, review: { name: string, date: Date, score: number, text: string, sentiment?: string, quest?: string, priority?: string }) {
    const { name, date, score, text, sentiment, quest, priority } = review;
    return fetch(EMAIL_URL!, {
            signal: AbortSignal.timeout(10000),
            redirect: 'error',
            method: "POST",
            body: JSON.stringify({
                to: email,
                subject: "You have a new review for your app",
                message: `A new review was posted to one of your apps. Details:
                    name: ${name},
                    date: ${date.toISOString()},
                    score: ${score},
                    sentiment: ${sentiment || ''},
                    quest: ${quest || ''},
                    priority: ${priority || ''}
                    comment: ${text}`,
                from: {
                    name: "App Review Alert",
                    email: "admin@wimeki.com",
                },
            }),
            headers: {
                "Content-Type": "application/json",
                "x-api-key": EMAIL_API_KEY || '',
            },
    });
}
