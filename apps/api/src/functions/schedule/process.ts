import { isPro } from '@libs/jobs/indexing-policy';
import { UserModel } from '@libs/models/user';
import { SubscriptionModel } from '@libs/models/subscription';
import { randomUUID } from 'node:crypto';
import { record, notificationScope } from '@libs/review-audit';
import { analyzeReviews, CollectedReview } from '@libs/services/review-analysis';
import { safeAIError } from '@libs/ai/errors';
import { ingestApp } from '@libs/ingestion/persist';
import { ReviewModel } from '@libs/models/review';
import { reviewJobsEnabled, consumeReviewNotification } from '@libs/jobs/review-jobs';
import { processAppJobs } from '@libs/jobs/review-worker';

const EMAIL_URL = process.env.EMAIL_URL;
const EMAIL_API_KEY = process.env.EMAIL_API_KEY;

async function notifyReview(review: any, owner: any) {
    const scope = { user: owner._id, reviewId: review._id, appId: review.appId };
    const meta = { runId: review.notificationRunId, attemptId: randomUUID() };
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
        const due = new Map<string, any>();
        const sendDue = async () => {
            for (const review of due.values()) {
                if (Date.now() + 12000 > deadlineAt) return;
                const claimed = await consumeReviewNotification(String(user._id), String(review.appId), review);
                if (!claimed) continue;
                const current = claimed;
                if (new Date(current.date).getTime() >= Date.now() - 86400000) await notifyReview(current, user);
                else await record(notificationScope(current), 'NOTIFICATION_SKIPPED',
                    { runId: current.notificationRunId, reason: 'OLDER_THAN_24H' });
            }
            due.clear();
        };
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
                if (result.createdIds.includes(String(review._id)) && new Date(review.date).getTime() >= Date.now() - 86400000)
                    due.set(String(review._id), review);
                await record({ user: user._id, reviewId: review._id, appId: app._id },
                    result.createdIds.includes(String(review._id)) ? 'REVIEW_CREATED' : 'REVIEW_UPDATED', { store: app.store, rating: review.rating });
            }
        }
        if (reviewJobsEnabled()) {
            // Recover unclaimed alerts after a deadline or an interrupted scrape.
            const pending = await ReviewModel.find({ user: user._id, appId: { $in: apps.map(app => app._id) },
                aiNotifyPending: true }).sort({ date: -1 }).limit(50);
            for (const review of pending) due.set(String(review._id), review);
            await sendDue();
            for (const app of apps) {
                if (Date.now() + 25000 > deadlineAt) break;
                try {
                    await processAppJobs(String(user._id), String(app._id), deadlineAt);
                } catch (error) {
                    console.warn('review_jobs_paused', { code: safeAIError(error) });
                }
            }
            continue;
        }
        try {
            for (let offset = 0; offset < changes.length; offset += 100) {
                const analyzed = await analyzeReviews(changes.slice(offset, offset + 100), {
                    tenantId: String(user._id), actorUid: user.uid, appIds: apps.map(app => String(app._id)), deadlineAt,
                });
                for (const review of analyzed) {
                    await record(notificationScope(review), 'REVIEW_CLASSIFIED', { runId: review.notificationRunId,
                        sentiment: review.sentiment, category: review.quest, priority: review.priority });
                    if (due.has(String(review._id))) due.set(String(review._id), review);
                }
            }
        } catch (error) {
            const code = safeAIError(error);
            console.error('review_analysis_failed', { code });
            await record({ user: user._id }, 'REVIEW_CLASSIFICATION_FAILED', { reason: code });
        }
        await sendDue();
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
                    ${sentiment ? 'Sentiment: ' + sentiment + ', category: ' + quest + ', priority: ' + priority : ''}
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
