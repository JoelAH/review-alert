import mongoose from 'mongoose';

const Schema = mongoose.Schema;

export const AuditLogSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
  reviewId: { type: Schema.Types.ObjectId, ref: 'Review', required: false, index: true },
  appId: { type: Schema.Types.ObjectId, required: false, index: true },
  event: { type: String, required: true, index: true },
  status: { type: String, enum: ['SUCCESS', 'ERROR'], required: true, index: true },
  message: { type: String, required: false },
  meta: { type: Schema.Types.Mixed, required: false },
  expiresAt: { type: Date, expires: 0 },
  createdAt: { type: Date, default: Date.now, index: true }
});

export type AuditLog = {
  _id?: any;
  user?: string;
  reviewId?: string;
  appId?: string;
  event: string;
  status: 'SUCCESS' | 'ERROR';
  message?: string;
  meta?: Record<string, any>;
  createdAt?: Date;
};

export const AuditLogModel = mongoose.model('AuditLog', AuditLogSchema);
