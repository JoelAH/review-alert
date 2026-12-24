import type { ClassificationPlan } from '../jobs/classification-policy';
import { AIError } from './errors';

export function positiveInteger(name: string, fallback?: number) {
  const raw = process.env[name];
  if (raw === undefined && fallback !== undefined) return fallback;
  if (!raw || !/^\d+$/.test(raw)) throw new AIError('AI_CONFIGURATION');
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new AIError('AI_CONFIGURATION');
  return value;
}

export function assertAIOwner(actorUid: string) {
  const allowlist = (process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (!allowlist.includes(actorUid)) throw new AIError('AI_DISABLED');
  assertProviderReady();
}
export function assertProviderReady() {
  // Raw automatic tracing stays disabled. Feature 04 exports allowlisted metadata explicitly.
  if ([process.env.LANGSMITH_TRACING, process.env.LANGCHAIN_TRACING_V2].includes('true')) throw new AIError('AI_CONFIGURATION');
  if (!process.env.OPENAI_API_KEY) throw new AIError('AI_CONFIGURATION');
}

export function usageBudgetConfig() {
  const usd = process.env.AI_MONTHLY_GLOBAL_USD_LIMIT?.trim() || undefined;
  if (usd !== undefined && (!/^\d+(\.\d{1,6})?$/.test(usd) || Number(usd) <= 0 || Number(usd) > 10000)) throw new AIError('AI_CONFIGURATION');
  return { limits: {
    global: positiveInteger('AI_MONTHLY_GLOBAL_TOKEN_LIMIT'),
    tenant: positiveInteger('AI_MONTHLY_TENANT_TOKEN_LIMIT'),
    user: positiveInteger('AI_MONTHLY_USER_TOKEN_LIMIT'),
  }, maxRequests: Math.min(positiveInteger('AI_MONTHLY_REQUEST_LIMIT', 1000), 10000),
  globalCostLimit: usd ? Math.floor(Number(usd) * 1000000) : undefined };
}

export function classificationConfig(actorUid: string, plan?: ClassificationPlan) {
  if (process.env.AI_CLASSIFICATION_ENABLED !== 'true') throw new AIError('AI_DISABLED');
  if (plan) {
    if (actorUid !== plan.uid || !usageBudgetConfig().globalCostLimit) throw new AIError('AI_CONFIGURATION');
    assertProviderReady();
  } else assertAIOwner(actorUid);
  const model = process.env.AI_CLASSIFICATION_MODEL || 'gpt-6-luna';
  if (model !== 'gpt-6-luna') throw new AIError('AI_CONFIGURATION');
  return {
    model,
    batchSize: plan?.batchSize ?? 10,
    classificationPlan: plan,
    maxInputTokens: 16000,
    maxOutputTokens: plan ? 2000 : 4096,
    timeoutMs: 20000,
    attempts: plan ? 1 : 2,
    ...usageBudgetConfig(),
  };
}
export type ClassificationConfig = ReturnType<typeof classificationConfig>;
