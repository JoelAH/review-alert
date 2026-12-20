import { AIRunModel } from '../models/ai-run';
import { analysisFailureStatus, AIErrorCode } from './errors';
import { CLASSIFICATION_PROMPT_VERSION, CLASSIFICATION_SCHEMA_VERSION } from './versions';
import { EMBEDDING_PROFILE, DOCUMENT_EMBEDDING_PROFILE } from '../ingestion/identity';

export const AI_RUN_RETENTION_DAYS = 30;
type RunSummary = {
  executionId: string;
  tenantId: string;
  model?: string;
  operation?: 'review.classification' | 'review.embedding' | 'search.embedding' | 'document.embedding' | 'assistant.answer';
  reviewCount: number;
  chunkCount?: number;
  attempts: number;
  retries: number;
  inputTokens: number;
  outputTokens: number;
  unknownUsageAttempts: number;
  estimatedKnownCostUsd: number;
  errorCode?: AIErrorCode;
  startedAt: number;
  completedAt: number;
  deadlineAt?: number;
};

// Terminal operational history, not a workflow checkpoint or authoritative usage
// ledger. Never accept review content, raw provider errors, or arbitrary metadata.
export async function saveClassificationRun(run: RunSummary): Promise<boolean> {
  if (run.deadlineAt && Date.now() + 1500 > run.deadlineAt) {
    console.warn('ai_run_history_skipped', { execution_id: run.executionId, reason: 'deadline' });
    return false;
  }
  try {
    const profile = run.operation === 'document.embedding' ? DOCUMENT_EMBEDDING_PROFILE : EMBEDDING_PROFILE;
    await AIRunModel.updateOne({ _id: run.executionId, tenantId: run.tenantId }, { $setOnInsert: {
      tenantId: run.tenantId,
      operation: run.operation || 'review.classification',
      status: run.errorCode ? analysisFailureStatus(run.errorCode) : 'completed',
      ...(run.model ? { model: run.model } : {}),
      promptVersion: run.operation?.endsWith('.embedding') ? profile.pipelineVersion : run.operation === 'assistant.answer' ? 'assistant-answer-v1' : CLASSIFICATION_PROMPT_VERSION,
      schemaVersion: run.operation?.endsWith('.embedding') ? 'embedding-response-v1' : run.operation === 'assistant.answer' ? 'grounded-answer-v1' : CLASSIFICATION_SCHEMA_VERSION,
      reviewCount: run.reviewCount,
      ...(run.operation === 'document.embedding' ? { chunkCount: run.chunkCount || 0 } : {}),
      attempts: run.attempts,
      retries: run.retries,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      unknownUsageAttempts: run.unknownUsageAttempts,
      estimatedKnownCostUsd: run.estimatedKnownCostUsd,
      ...(run.errorCode ? { errorCode: run.errorCode } : {}),
      startedAt: new Date(run.startedAt),
      completedAt: new Date(run.completedAt),
      latencyMs: Math.max(0, run.completedAt - run.startedAt),
      expiresAt: new Date(run.completedAt + AI_RUN_RETENTION_DAYS * 86400000),
    } }, { upsert: true, runValidators: true, maxTimeMS: 500 });
    return true;
  } catch {
    // Preserve the primary result/error if optional history storage is unavailable.
    console.warn('ai_run_history_failed', { execution_id: run.executionId });
    return false;
  }
}

export async function pruneAIRuns() {
  await AIRunModel.deleteMany({ expiresAt: { $lt: new Date() } }, { maxTimeMS: 5000 });
}
