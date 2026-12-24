import { UserModel } from '../models/user';
import { SubscriptionModel } from '../models/subscription';
import { isPro } from './indexing-policy';
import { positiveInteger } from '../ai/config';
import { AIError } from '../ai/errors';

export const customerClassification = () => process.env.AI_CUSTOMER_CLASSIFICATION_ENABLED === 'true' &&
  process.env.AI_CLASSIFICATION_ENABLED === 'true' && process.env.AI_REVIEW_JOBS_ENABLED === 'true';

// Only the scheduled worker constructs this scope. Recheck before each paid batch.
export async function classificationPlan(uid: string, tenantId: string, appId: string) {
  if (!customerClassification()) throw new AIError('AI_DISABLED');
  const owner = await UserModel.findOne({ _id: tenantId, uid }).select('apps._id').lean();
  const pro = isPro(await SubscriptionModel.findOne({ uid }));
  if (!owner?.apps.slice(0, pro ? 50 : 1).some(a => String(a._id) === appId)) throw new AIError('AI_DISABLED');
  const requests = pro ? positiveInteger('AI_PRO_CLASSIFICATION_BATCHES', 20) : positiveInteger('AI_FREE_CLASSIFICATION_BATCHES', 1);
  return { uid, tenantId, appId, requests, batchSize: pro ? 10 : 5, tokens: pro ? 25000 : 18000 };
}
export type ClassificationPlan = Awaited<ReturnType<typeof classificationPlan>>;
