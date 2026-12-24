import { createHash, randomUUID } from 'node:crypto';
import { AIUsageModel } from '@libs/models/ai-usage';
import type { AIContext } from './classification-schema';
import type { ClassificationConfig } from './config';
import { AIError } from './errors';

type Bucket = { id: string; limit: number; costLimit?: number; requests?: number };
export type UsageReservation = { id: string; buckets: Bucket[]; tokens: number; cost: number; pricing?: 'embedding' };
export type UsageConfig = Pick<ClassificationConfig, 'model' | 'limits' | 'maxRequests' | 'globalCostLimit'> & { pricing?: 'embedding'; indexTokenLimit?: number; classificationPlan?: ClassificationConfig['classificationPlan'] };
export type ModelUsage = { inputTokens: number; outputTokens: number };

export async function pruneUsage() {
  await AIUsageModel.deleteMany({ expiresAt: { $lt: new Date() } });
}

// Standard-rate estimate for the single allowed model; not provider invoice data.
export function estimateCost(usage: ModelUsage, pricing?: 'embedding') {
  if (pricing === 'embedding') return Math.ceil(usage.inputTokens * 0.02);
  return Math.ceil(usage.inputTokens * 0.1 + usage.outputTokens * 0.5);
}

export async function reserveUsage(context: AIContext, config: UsageConfig, usage: ModelUsage): Promise<UsageReservation> {
  const period = new Date().toISOString().slice(0, 7); // UTC billing month
  const userHash = createHash('sha256').update(context.actorUid).digest('hex');
  const buckets: Bucket[] = [
    { id: `global:${period}`, limit: config.limits.global, costLimit: config.globalCostLimit },
    { id: `tenant:${context.tenantId.toLowerCase()}:${period}`, limit: config.limits.tenant },
    { id: `user:${userHash}:${period}`, limit: config.limits.user },
  ];
  // Reject an exhausted plan before consuming any shared request slots.
  if (config.indexTokenLimit !== undefined) {
    if (!Number.isSafeInteger(config.indexTokenLimit) || config.indexTokenLimit < 1 || config.pricing !== 'embedding')
      throw new AIError('AI_CONFIGURATION');
    buckets.unshift({ id: `review-index:${context.tenantId.toLowerCase()}:${period}`, limit: config.indexTokenLimit });
  }
  const plan = config.classificationPlan;
  if (plan) {
    if (config.pricing || !config.globalCostLimit || context.actorUid !== plan.uid || context.tenantId !== plan.tenantId ||
        context.appIds.length !== 1 || context.appIds[0] !== plan.appId) throw new AIError('AI_DISABLED');
    buckets.unshift({ id: 'review-classification:' + plan.tenantId + ':' + period, limit: plan.tokens, requests: plan.requests });
  }
  const reservation: UsageReservation = { id: randomUUID(), buckets: [], tokens: usage.inputTokens + usage.outputTokens,
    cost: estimateCost(usage, config.pricing), ...(config.pricing ? { pricing: config.pricing } : {}) };
  try {
    for (const bucket of buckets) {
      try {
        await AIUsageModel.updateOne({ _id: bucket.id }, { $setOnInsert: {
          tokens: 0, requests: 0, estimatedCostMicroUsd: 0, reservations: {},
          expiresAt: new Date(Date.now() + 90 * 86400000),
        } }, { upsert: true });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
      const path = `reservations.${reservation.id}`;
      const filter: Record<string, unknown> = {
        _id: bucket.id, tokens: { $lte: bucket.limit - reservation.tokens },
        requests: { $lt: Math.min(bucket.requests ?? config.maxRequests, config.maxRequests) }, [path]: { $exists: false },
      };
      if (bucket.costLimit !== undefined) filter.estimatedCostMicroUsd = { $lte: bucket.costLimit - reservation.cost };
      const admitted = await AIUsageModel.findOneAndUpdate(filter, {
        $inc: { tokens: reservation.tokens, requests: 1, estimatedCostMicroUsd: reservation.cost },
        $set: { [path]: { state: 'reserved', reservedTokens: reservation.tokens, reservedCost: reservation.cost, model: config.model, at: new Date() } },
      }, { new: true });
      if (!admitted) throw new AIError('AI_QUOTA_EXCEEDED');
      reservation.buckets.push(bucket);
    }
    return reservation;
  } catch (error) {
    // No provider call has started. Refund only this attempt's admitted scopes.
    // A failed refund leaves conservative over-accounting, never extra allowance.
    await cancelUsage(reservation).catch(() => undefined);
    if (error instanceof AIError) throw error;
    throw new AIError('AI_USAGE_UNAVAILABLE');
  }
}

export async function cancelUsage(reservation: UsageReservation) {
  for (const bucket of reservation.buckets) {
    const path = `reservations.${reservation.id}`;
    await AIUsageModel.updateOne({ _id: bucket.id, [`${path}.state`]: 'reserved' }, {
      // Admission attempts also count toward the request cap, bounding metadata
      // even if a caller repeatedly exhausts a later tenant/user bucket.
      $inc: { tokens: -reservation.tokens, estimatedCostMicroUsd: -reservation.cost },
      $set: { [`${path}.state`]: 'cancelled' },
    });
  }
}

export async function settleUsage(reservation: UsageReservation, usage?: ModelUsage) {
  const actualTokens = usage ? usage.inputTokens + usage.outputTokens : reservation.tokens;
  const actualCost = usage ? estimateCost(usage, reservation.pricing) : reservation.cost;
  try {
    for (const bucket of reservation.buckets) {
      const path = `reservations.${reservation.id}`;
      // Counter delta and state transition are one conditional atomic update.
      // Replayed settlement cannot refund a reservation twice.
      await AIUsageModel.updateOne({ _id: bucket.id, [`${path}.state`]: 'reserved' }, {
        $inc: { tokens: actualTokens - reservation.tokens, estimatedCostMicroUsd: actualCost - reservation.cost },
        $set: { [`${path}.state`]: usage ? 'settled' : 'uncertain', [`${path}.usage`]: usage || null },
      });
    }
  } catch {
    throw new AIError('AI_USAGE_UNAVAILABLE');
  }
}
