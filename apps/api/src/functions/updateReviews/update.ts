import { UserModel } from '@libs/models/user';
import { analyzeReviews } from '@libs/services/review-analysis';
import { safeAIError } from '@libs/ai/errors';
import { RequestError } from '@libs/security/auth';
import { ingestApp } from '@libs/ingestion/persist';
import { reviewJobsEnabled } from '@libs/jobs/review-jobs';

export async function update(updatedIds: string[], actorUid: string, deadlineAt?: number): Promise<{ processed: string[] }> {
    if (!Array.isArray(updatedIds) || !updatedIds.length || updatedIds.length > 10 ||
        updatedIds.some(id => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) || new Set(updatedIds.map(id => id.toLowerCase())).size !== updatedIds.length) {
        throw new RequestError('Invalid app IDs', 400);
    }
    const user = await UserModel.findOne({ uid: actorUid });
    if (!user) throw new RequestError('User not found', 404);
    const apps = updatedIds.map(id => user.apps.find(app => app._id.toString() === id.toLowerCase()));
    if (apps.some(app => !app)) throw new RequestError('App access denied', 403);
    const processed: string[] = [];
    for (const app of apps) {
        if (deadlineAt && Date.now() + 12000 > deadlineAt) break;
        const result = await ingestApp({ tenantId: user._id.toString(), appId: app._id.toString(),
            actorUid: user.uid, store: app.store, externalAppId: app.appId }, deadlineAt);
        processed.push(app._id.toString());
        if (reviewJobsEnabled()) continue;
        try {
            for (let offset = 0; offset < result.changes.length; offset += 100) {
                await analyzeReviews(result.changes.slice(offset, offset + 100).map(review => ({
                    id: String(review._id), text: review.comment, appId: app._id.toString(), contentHash: review.contentHash,
                })), { tenantId: user._id.toString(), actorUid: user.uid, appIds: [app._id.toString()], deadlineAt });
            }
        } catch (error) {
            console.error('review_analysis_failed', { code: safeAIError(error) });
        }
    }
    return { processed };
}
