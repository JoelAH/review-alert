import mongoose from 'mongoose';

// One monthly bucket per global/tenant/user scope. The built-in _id index is
// sufficient for admission; no production index is created on application startup.
interface UsageBucket {
  _id: string;
  tokens: number;
  requests: number;
  estimatedCostMicroUsd: number;
  reservations: Record<string, unknown>;
  expiresAt: Date;
}
const schema = new mongoose.Schema<UsageBucket>({
  _id: String,
  tokens: { type: Number, default: 0 },
  requests: { type: Number, default: 0 },
  estimatedCostMicroUsd: { type: Number, default: 0 },
  reservations: { type: mongoose.Schema.Types.Mixed, default: {} },
  expiresAt: Date,
}, { autoIndex: false, autoCreate: false, versionKey: false });

const existing = mongoose.models.AIUsage as mongoose.Model<UsageBucket> | undefined;
export const AIUsageModel = existing || mongoose.model<UsageBucket>('AIUsage', schema, 'ai_usage');
