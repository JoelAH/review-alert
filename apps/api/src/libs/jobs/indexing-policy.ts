import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { SubscriptionModel, Subscription } from '../models/subscription';
import { UserModel } from '../models/user';
import { AIUsageModel } from '../models/ai-usage';
import { assertProviderReady, positiveInteger, usageBudgetConfig } from '../ai/config';
import { AIError } from '../ai/errors';

export function isPro(subscription?: Partial<Subscription> | null, now = Date.now()) {
  return subscription?.proOverride === true || subscription?.status === 'active' ||
    (subscription?.status === 'cancelled' && !!subscription.expiresAt && +new Date(subscription.expiresAt) > now);
}

export const automaticIndexing = () => process.env.AI_CUSTOMER_INDEXING_ENABLED === 'true';
type Scope = { uid: string; tenantId: string; appId: string; tokens: number };
const current = new AsyncLocalStorage<Scope>();

export function indexingScope(tenantId: string, appId: string) {
  const scope = current.getStore();
  return scope?.tenantId === tenantId && scope.appId === appId ? scope : undefined;
}

// Match the dashboard's app ordering. Free accounts have no paid embedding allowance.
export async function eligibleScope(uid: string, tenantId: string, appId: string): Promise<Scope | undefined> {
  if (!automaticIndexing() || process.env.AI_EMBEDDINGS_ENABLED !== 'true' ||
      process.env.AI_REVIEW_JOBS_ENABLED !== 'true') return;
  const owner = await UserModel.findOne({ _id: tenantId, uid }).select('apps._id').lean();
  if (!owner?.apps.slice(0, 50).some(app => String(app._id) === appId)) return;
  if (!isPro(await SubscriptionModel.findOne({ uid }))) return;
  assertProviderReady();
  positiveInteger('AI_EMBEDDING_MAX_DB_BYTES');
  const budget = usageBudgetConfig();
  if (!Number.isSafeInteger(budget.globalCostLimit) || !budget.globalCostLimit) throw new AIError('AI_CONFIGURATION');
  const tokens = positiveInteger('AI_PRO_INDEX_MONTHLY_TOKENS', 100000);
  return { uid, tenantId, appId, tokens };
}

export async function withCustomerIndexing(uid: string, tenantId: string, appId: string, work: () => Promise<void>) {
  const scope = await eligibleScope(uid, tenantId, appId);
  if (!scope) return;
  // Avoid growing the queue after exhaustion. Atomic admission still happens before billing.
  const month = new Date().toISOString().slice(0, 7);
  const budget = usageBudgetConfig();
  const indexId = 'review-index:' + tenantId + ':' + month;
  const tenantKey = 'tenant:' + tenantId + ':' + month;
  const globalKey = 'global:' + month;
  const userKey = 'user:' + createHash('sha256').update(uid).digest('hex') + ':' + month;
  const rows = await AIUsageModel.find({ _id: { $in: [indexId, tenantKey, globalKey, userKey] } })
    .select('tokens requests estimatedCostMicroUsd').lean();
  for (const row of rows) {
    if (row.requests >= budget.maxRequests) return;
    if (row._id === indexId && row.tokens >= scope.tokens) return;
    if (row._id === userKey && row.tokens >= budget.limits.user) return;
    if (row._id === tenantKey && row.tokens >= budget.limits.tenant) return;
    if (row._id === globalKey && (row.tokens >= budget.limits.global ||
        row.estimatedCostMicroUsd >= budget.globalCostLimit!)) return;
  }
  await current.run(scope, work);
}
