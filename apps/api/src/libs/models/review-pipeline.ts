import mongoose from 'mongoose';
const S = mongoose.Schema;
const options = { autoCreate: false, autoIndex: false, bufferCommands: false, versionKey: false } as const;
const owner = { tenantId: { type: S.Types.ObjectId, required: true }, appId: { type: S.Types.ObjectId, required: true } };
const model = (name: string, fields: Record<string, unknown>, collection: string): mongoose.Model<any> =>
  mongoose.models[name] || mongoose.model<any>(name, new S(fields, options), collection);

// Native unique _id indexes provide concurrency safety without a production index migration.
export const ReviewSourceModel = model('ReviewSource', { _id: String, ...owner, reviewId: S.Types.ObjectId,
  store: String, externalAppId: String, createdAt: Date }, 'review_sources');
export const ReviewIngestionModel = model('ReviewIngestion', { _id: String, ...owner, checkedAt: Date,
  pages: Number, received: Number, accepted: Number, changed: Number, skipped: Number,
  hasMore: Boolean, nextCursor: String, status: String, errorCode: String }, 'review_ingestion_state');
export const AIJobModel = model('ReviewAIJob', { _id: String, ...owner, reviewId: S.Types.ObjectId,
  kind: { type: String, enum: ['classification', 'embedding'] },
  state: { type: String, enum: ['pending', 'leased', 'calling', 'done', 'deferred', 'failed', 'uncertain', 'obsolete'] },
  profileId: String, inputHash: String, sourceContentHash: String, leaseToken: String, leaseUntil: Date,
  attempts: Number, availableAt: Date, createdAt: Date, updatedAt: Date, errorCode: String,
  reservationId: String, notifyOwner: Boolean }, 'ai_jobs');
export const AIEvidenceModel = model('AIEvidence', { _id: String, ...owner, sourceId: S.Types.ObjectId,
  sourceType: { type: String, enum: ['review'] }, sourceContentHash: String, inputHash: String,
  profileId: String, model: String, dimensions: Number, pipelineVersion: String,
  vector: { type: [Number], select: false }, status: { type: String, enum: ['ready', 'stale'] },
  sourceReviewId: String, sourceUrl: String, sourceStore: String, appVersion: String, rating: Number,
  category: String, reviewDate: Date, createdAt: Date, updatedAt: Date }, 'ai_evidence');
export const AIBackfillModel = model('AIBackfill', { _id: String, ...owner, profileId: String,
  cursorDate: Date, cursorId: S.Types.ObjectId, upperBound: Date, scanned: Number,
  state: String, updatedAt: Date, leaseToken: String, leaseUntil: Date }, 'ai_backfills');
export const AIPipelineControlModel = model('AIPipelineControl', { _id: String, used: Number,
  slots: { type: S.Types.Mixed, default: {} }, leaseToken: String, leaseUntil: Date }, 'ai_pipeline_control');
