import { AIEvidenceModel } from '../models/review-pipeline';
import { UserModel } from '../models/user';
import { automaticIndexing } from './indexing-policy';

// App removal changes the embedded apps list. A downgrade never removes an app.
// Check a live account twice and skip missing accounts.
export async function pruneRemovedAppVectors() {
  if (!automaticIndexing()) return;
  const candidates = await AIEvidenceModel.aggregate([
    { $match: { sourceType: 'review', tenantId: { $type: 'objectId' }, appId: { $type: 'objectId' } } },
    { $group: { _id: { tenantId: '$tenantId', appId: '$appId' } } },
    { $lookup: { from: UserModel.collection.name, localField: '_id.tenantId', foreignField: '_id', as: 'owner' } },
    { $unwind: '$owner' },
    { $match: { 'owner.apps': { $type: 'array' } } },
    { $match: { $expr: { $not: [{ $in: ['$_id.appId', '$owner.apps._id'] }] } } },
    { $project: { _id: 1 } }, { $limit: 10 },
  ]).option({ maxTimeMS: 3000 });
  for (const { _id: { tenantId, appId } } of candidates) {
    const removed = await UserModel.exists({ _id: tenantId, 'apps._id': { $ne: appId },
      $expr: { $isArray: '$apps' } });
    if (removed) await AIEvidenceModel.deleteMany({ tenantId, appId, sourceType: 'review' }).maxTimeMS(1500);
  }
}
