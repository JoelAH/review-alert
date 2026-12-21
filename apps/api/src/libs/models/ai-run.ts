import mongoose from 'mongoose';
import type { AIErrorCode } from '../ai/errors';

export interface AIRun {
  _id: string; // Same execution ID used in logs and LangSmith.
  tenantId: mongoose.Types.ObjectId;
  operation: 'review.classification' | 'review.embedding' | 'search.embedding' | 'document.embedding' | 'assistant.answer';
  status: 'completed' | 'failed' | 'deferred';
  model?: string;
  promptVersion: string;
  schemaVersion: string;
  reviewCount: number;
  chunkCount?: number;
  attempts: number;
  retries: number;
  inputTokens: number;
  outputTokens: number;
  unknownUsageAttempts: number;
  estimatedKnownCostUsd: number;
  errorCode?: AIErrorCode;
  startedAt: Date;
  completedAt: Date;
  latencyMs: number;
  expiresAt: Date;
}

const count = { type: Number, required: true, min: 0 };
const schema = new mongoose.Schema<AIRun>({
  _id: { type: String, required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  operation: { type: String, enum: ['review.classification', 'review.embedding', 'search.embedding', 'document.embedding', 'assistant.answer'], required: true },
  status: { type: String, enum: ['completed', 'failed', 'deferred'], required: true },
  model: { type: String, maxlength: 80 },
  promptVersion: { type: String, required: true },
  schemaVersion: { type: String, required: true },
  reviewCount: count,
  chunkCount: { type: Number, min: 0 },
  attempts: count,
  retries: count,
  inputTokens: count,
  outputTokens: count,
  unknownUsageAttempts: count,
  estimatedKnownCostUsd: count,
  errorCode: { type: String, enum: ['AI_DISABLED', 'AI_CONFIGURATION', 'AI_INVALID_INPUT', 'AI_INVALID_OUTPUT',
    'AI_QUOTA_EXCEEDED', 'AI_CAPACITY_LIMIT', 'AI_USAGE_UNAVAILABLE', 'AI_PROVIDER_FAILED', 'AI_TIME_BUDGET', 'AI_PERSISTENCE_FAILED'] },
  startedAt: { type: Date, required: true },
  completedAt: { type: Date, required: true },
  latencyMs: count,
  expiresAt: { type: Date, required: true },
}, { autoIndex: false, autoCreate: false, bufferCommands: false, versionKey: false, strict: 'throw' });

// No index migration on startup. The existing scheduler prunes expired records.
const existing = mongoose.models.AIRun as mongoose.Model<AIRun> | undefined;
export const AIRunModel = existing || mongoose.model<AIRun>('AIRun', schema, 'ai_runs');
