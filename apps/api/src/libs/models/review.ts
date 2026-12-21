import mongoose from 'mongoose';

const Schema = mongoose.Schema;

export const ReviewSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  appId: { type: Schema.Types.ObjectId, required: true, index: true },
  name: { type: String, required: true, trim: true },
  comment: { type: String, required: true },
  date: { type: Date, required: true, index: true },
  rating: { type: Number, required: true, min: 1, max: 5 },
  sentiment: {
    type: String,
    required: false,
    index: true
  },
  quest: {
    type: String,
    required: false
  },
  priority: {
    type: String,
    required: false,
    index: true
  },
  summary: {
    type: String,
    required: false,
    index: true
  },
  // Additive platform provenance; absent on legacy records until observed/backfilled.
  aiQueuePending: { type: Boolean, required: false },
  notificationRunId: { type: String, required: false },
  aiNotifyPending: { type: Boolean, required: false },
  sourceKey: { type: String, required: false },
  sourceStore: { type: String, required: false },
  sourceIdentityKind: { type: String, enum: ['platform', 'fallback'], required: false },
  sourceReviewId: { type: String, required: false },
  sourceUrl: { type: String, required: false },
  sourceUpdatedAt: { type: Date, required: false },
  appVersion: { type: String, required: false },
  contentHash: { type: String, required: false },
  analysisContentHash: { type: String, required: false },
  analysisStatus: { type: String, enum: ['pending', 'classified', 'failed', 'deferred'], required: false },
  analysisErrorCode: { type: String, required: false },
  questId: { type: Schema.Types.ObjectId, required: false, index: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

ReviewSchema.pre("save", function() {
  this.updatedAt = new Date();
});

export type Review = {
  _id?: any;
  user: string; // ObjectId as string
  appId: string; // ObjectId as string
  name: string;
  comment: string;
  date: Date;
  rating: number;
  sentiment: string;
  quest?: string;
  priority?: string;
  summary?: string;
  sourceKey?: string;
  sourceStore?: string;
  sourceIdentityKind?: 'platform' | 'fallback';
  sourceReviewId?: string;
  sourceUrl?: string;
  sourceUpdatedAt?: Date;
  appVersion?: string;
  contentHash?: string;
  analysisContentHash?: string;
  analysisStatus?: 'pending' | 'classified' | 'failed' | 'deferred';
  analysisErrorCode?: string;
  questId?: string; // ObjectId as string, optional reference to created quest
  createdAt?: Date;
  updatedAt?: Date;
}

export const ReviewModel = mongoose.model('Review', ReviewSchema)
