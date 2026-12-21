import mongoose from 'mongoose';

const options = { autoIndex: false, autoCreate: false, bufferCommands: false, versionKey: false, strict: 'throw' } as const;
const controlEventSchema = new mongoose.Schema({
  requestId: String, operation: String, version: Number, expectedVersion: Number,
  allowPaidEmbeddingCalls: Boolean, actorHash: String, at: Date,
  previousState: String, previousEmbeddingStatus: String, previousReservationId: String,
  state: String, embeddingStatus: String,
}, { _id: false, strict: 'throw' });
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  appId: { type: mongoose.Schema.Types.ObjectId, required: true },
  filename: { type: String, required: true, maxlength: 180 },
  contentType: { type: String, required: true, enum: ['application/pdf', 'text/plain', 'text/markdown'] },
  sizeBytes: { type: Number, required: true, min: 1, max: 5 * 1024 * 1024 },
  revision: { type: Number, required: true, min: 1 },
  state: { type: String, required: true, enum: ['pending_upload', 'validating', 'uploaded_unverified', 'extracting', 'chunked', 'extraction_failed', 'failed', 'cancel_requested', 'cancelled'] },
  uploadKey: String, verifiedKey: String, storageBucket: String, checksumSha256: String, sha256: String,
  verifiedAt: Date, leaseToken: String, leaseUntil: Date, quotaReleasedAt: Date,
  cleanupLeaseToken: String, cleanupLeaseUntil: Date,
  extractionAttempts: { type: Number, min: 0 }, extractionError: String,
  chunkSetId: String, extractionProfile: String, chunkCount: Number, extractedAt: Date,
  embeddingStatus: { type: String, enum: ['pending', 'leased', 'calling', 'embedded', 'deferred', 'uncertain', 'failed', 'approval_required'] },
  embeddingLeaseToken: String, embeddingLeaseUntil: Date, embeddingAvailableAt: Date,
  embeddingError: String, embeddingReservationId: String, embeddingProfileId: String, embeddedAt: Date,
  activeEmbeddingProfileId: String, embeddingCacheOnly: Boolean,
  processingVersion: { type: Number, min: 0, max: 100 }, lastProcessingRequestAt: Date,
  controlHistory: { type: [controlEventSchema], default: undefined },
  createdAt: { type: Date, required: true }, updatedAt: { type: Date, required: true },
  uploadExpiresAt: { type: Date, required: true },
}, options);
type KnowledgeDocument = mongoose.InferSchemaType<typeof schema>;
const existingDocument = mongoose.models.KnowledgeDocument as mongoose.Model<KnowledgeDocument> | undefined;
export const KnowledgeDocumentModel = existingDocument || mongoose.model<KnowledgeDocument>('KnowledgeDocument', schema, 'knowledge_documents');

// One bounded atomic result per extraction attempt. Readers must first authorize
// the parent document and require its active chunkSetId; this is not a search API.
const chunkSchema = new mongoose.Schema({ ordinal: Number, text: String, sha256: String, page: Number, heading: String }, { _id: false, strict: 'throw' });
const chunkSetSchema = new mongoose.Schema({
  _id: { type: String, required: true }, tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  appId: { type: mongoose.Schema.Types.ObjectId, required: true }, documentId: { type: String, required: true },
  revision: { type: Number, required: true }, sourceSha256: { type: String, required: true }, profile: { type: String, required: true },
  chunks: { type: [chunkSchema], required: true }, textBytes: Number, pageCount: Number, emptyPages: [Number],
  createdAt: { type: Date, required: true }, pruneCheckedAt: Date,
}, options);
type ChunkSet = mongoose.InferSchemaType<typeof chunkSetSchema>;
export const DocumentChunkSetModel = (mongoose.models.DocumentChunkSet as mongoose.Model<ChunkSet> | undefined) ||
  mongoose.model<ChunkSet>('DocumentChunkSet', chunkSetSchema, 'knowledge_chunk_sets');

// Derived vectors contain no source text. Retrieval must hydrate and authorize
// the current document/chunk set, never trust an eventually consistent index.
const vectorSchema = new mongoose.Schema({
  _id: { type: String, required: true }, tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  appId: { type: mongoose.Schema.Types.ObjectId, required: true }, documentId: { type: String, required: true },
  chunkSetId: { type: String, required: true }, revision: { type: Number, required: true },
  sourceSha256: { type: String, required: true }, chunkOrdinal: { type: Number, required: true }, chunkSha256: { type: String, required: true },
  inputHash: { type: String, required: true }, profileId: { type: String, required: true }, model: String,
  dimensions: Number, pipelineVersion: String,
  vector: { type: [Number], required: true, select: false }, createdAt: { type: Date, required: true }, pruneCheckedAt: Date,
}, options);
type DocumentVector = mongoose.InferSchemaType<typeof vectorSchema>;
export const DocumentVectorModel = (mongoose.models.DocumentVector as mongoose.Model<DocumentVector> | undefined) ||
  mongoose.model<DocumentVector>('DocumentVector', vectorSchema, 'knowledge_vectors');

// One tenant-owned atomic quota record; no new compound index or transactions.
// Only active reservations remain in this map; cancellation removes its entry.
const quotaSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, required: true },
  count: { type: Number, required: true, min: 0 }, bytes: { type: Number, required: true, min: 0 },
  reservations: { type: mongoose.Schema.Types.Mixed, required: true },
  reconciledAt: Date,
}, options);
type DocumentQuota = mongoose.InferSchemaType<typeof quotaSchema>;
const existingQuota = mongoose.models.DocumentQuota as mongoose.Model<DocumentQuota> | undefined;
export const DocumentQuotaModel = existingQuota || mongoose.model<DocumentQuota>('DocumentQuota', quotaSchema, 'document_quotas');

const windowSchema = new mongoose.Schema({ _id: String, count: Number, expiresAt: Date }, options);
type DocumentWindow = mongoose.InferSchemaType<typeof windowSchema>;
export const DocumentWindowModel = (mongoose.models.DocumentWindow as mongoose.Model<DocumentWindow> | undefined) ||
  mongoose.model<DocumentWindow>('DocumentWindow', windowSchema, 'document_upload_windows');
