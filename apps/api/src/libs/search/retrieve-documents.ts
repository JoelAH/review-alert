import { isDelegated } from './delegation';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { z } from 'zod';
import { UserModel } from '../models/user';
import { KnowledgeDocumentModel, DocumentChunkSetModel, DocumentVectorModel } from '../models/knowledge-document';
import { RequestError } from '../security/auth';
import { AIError } from '../ai/errors';
import { documentEmbeddingInput, DOCUMENT_EMBEDDING_PROFILE as profile, DOCUMENT_PROFILE_ID as profileId, hash } from '../ingestion/identity';
import { EXTRACTION_PROFILE, EXTRACTION_LIMITS } from '../documents/extraction-contract';
import { DOCUMENT_VECTOR_INDEX } from './document-vector-index';
import { hasPublishedEmbedding, publishedEmbeddingFilter } from '../documents/processing-policy';

const objectId = z.string().regex(/^[a-f\d]{24}$/i).transform(id => id.toLowerCase());
const uuid = z.string().uuid().transform(id => id.toLowerCase());
export const DocumentVectorSearchSchema = z.strictObject({
  appIds: z.array(objectId).min(1).max(50).refine(ids => new Set(ids).size === ids.length),
  documentIds: z.array(uuid).min(1).max(20).refine(ids => new Set(ids).size === ids.length).optional(),
  profileId: z.literal(profileId),
  queryVector: z.array(z.number().finite().min(-1).max(1)).length(profile.dimensions)
    .refine(v => v.reduce((sum, n) => sum + n * n, 0) > 1e-12),
});
export type DocumentVectorSearch = z.infer<typeof DocumentVectorSearchSchema>;
export type RetrievedDocumentChunk = {
  documentId: string; appId: string; filename: string; text: string; score: number;
  source: { documentId: string; revision: number; chunkSetId: string; chunkOrdinal: number; page?: number; heading?: string };
};
export const DOCUMENT_RETRIEVAL_SETTINGS = { finalLimit: 4, evidenceLimit: 30, numCandidates: 100, minScore: 0.7, revision: 'document-live-source-v1' } as const;
export function documentRetrievalSettings() {
  const raw = process.env.AI_DOCUMENT_SEARCH_MIN_SCORE;
  if (raw === undefined) return { ...DOCUMENT_RETRIEVAL_SETTINGS };
  if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(raw)) throw new AIError('AI_CONFIGURATION');
  return { ...DOCUMENT_RETRIEVAL_SETTINGS, minScore: Number(raw) };
}
function ownsAll(owner: any, appIds: string[]) {
  const ids = new Set((owner?.apps || []).map(app => String(app._id)));
  return !!owner && appIds.every(id => ids.has(id));
}
export async function authorizeDocumentSearch(actorUid: string, appIds: string[], documentIds?: string[]) {
  if (typeof actorUid !== 'string' || !actorUid.trim() || actorUid.length > 128) throw new RequestError('Invalid document search request', 400);
  if (process.env.AI_DOCUMENT_SEARCH_ENABLED !== 'true' ||
      !isDelegated(actorUid) && !(process.env.AI_OWNER_UIDS || '').split(',').map(uid => uid.trim()).includes(actorUid)) throw new RequestError('Document search is disabled', 503);
  const owner = await UserModel.findOne({ uid: actorUid }).select({ _id: 1, 'apps._id': 1 }).maxTimeMS(500).lean();
  if (!ownsAll(owner, appIds)) throw new RequestError('App access denied', 403);
  const tenantId = new Types.ObjectId(String(owner._id));
  if (documentIds) {
    const docs = await KnowledgeDocumentModel.find({ _id: { $in: documentIds }, tenantId, appId: { $in: appIds },
      state: { $nin: ['cancel_requested', 'cancelled'] } }).select({ _id: 1 }).maxTimeMS(500).lean();
    if (new Set(docs.map(doc => doc._id)).size !== documentIds.length) throw new RequestError('Document access denied', 403);
  }
  return tenantId;
}

// Only backend-authenticated UID, never caller/LLM tenant IDs. Indexed metadata
// and text are not authoritative: hydrate live parents and bounded source sets.
export async function retrieveDocuments(actorUid: string, input: DocumentVectorSearch): Promise<RetrievedDocumentChunk[]> {
  const parsed = DocumentVectorSearchSchema.safeParse(input);
  if (!parsed.success) throw new RequestError('Invalid document search request', 400);
  const request = parsed.data;
  try {
    const settings = documentRetrievalSettings();
    const tenantId = await authorizeDocumentSearch(actorUid, request.appIds, request.documentIds);
    const apps = request.appIds.map(id => new Types.ObjectId(id));
    // Restrict candidates to currently completed documents as well. Otherwise
    // partial/stale documents can crowd all useful hits out of the bounded ANN pool.
    const parents = await KnowledgeDocumentModel.find({ tenantId, appId: { $in: apps }, state: 'chunked',
      ...publishedEmbeddingFilter(profileId),
      ...(request.documentIds ? { _id: { $in: request.documentIds } } : {}),
    }).select({ _id: 1, tenantId: 1, appId: 1, filename: 1, chunkSetId: 1, revision: 1, sha256: 1, extractionProfile: 1,
      state: 1, embeddingStatus: 1, embeddingProfileId: 1, activeEmbeddingProfileId: 1 }).maxTimeMS(500).lean();
    if (!parents.length) return [];
    const scope = { tenantId, appId: { $in: apps }, profileId, documentId: { $in: parents.map(doc => doc._id) } };
    const hits = await DocumentVectorModel.collection.aggregate([
      { $vectorSearch: { index: DOCUMENT_VECTOR_INDEX, path: 'vector', queryVector: request.queryVector,
        numCandidates: settings.numCandidates, limit: settings.evidenceLimit, filter: scope } },
      { $project: { _id: 1, score: { $meta: 'vectorSearchScore' } } },
    ], { maxTimeMS: 2000 }).toArray();
    const ranked = hits.filter(hit => typeof hit._id === 'string' && /^[a-f\d]{64}$/.test(hit._id) &&
      typeof hit.score === 'number' && Number.isFinite(hit.score) && hit.score >= settings.minScore && hit.score <= 1)
      .sort((a, b) => b.score - a.score).slice(0, settings.evidenceLimit);
    const rows = ranked.length ? await DocumentVectorModel.find({ ...scope, _id: { $in: ranked.map(hit => hit._id) },
      model: profile.model, dimensions: profile.dimensions, pipelineVersion: profile.pipelineVersion,
    }).select({ _id: 1, tenantId: 1, appId: 1, documentId: 1, chunkSetId: 1, revision: 1, sourceSha256: 1,
      chunkOrdinal: 1, chunkSha256: 1, inputHash: 1 }).maxTimeMS(500).lean() : [];
    const candidateParents = parents.filter(doc => rows.some(row => row.documentId === doc._id));
    const sets = candidateParents.length ? await DocumentChunkSetModel.find({ _id: { $in: candidateParents.map(doc => doc.chunkSetId) }, tenantId,
      appId: { $in: apps }, documentId: { $in: candidateParents.map(doc => doc._id) }, profile: EXTRACTION_PROFILE,
    }).select({ _id: 1, tenantId: 1, appId: 1, documentId: 1, revision: 1, sourceSha256: 1, profile: 1, chunks: 1 }).maxTimeMS(500).lean() : [];
    const byRow = new Map(rows.map(row => [row._id, row])), byParent = new Map(parents.map(doc => [doc._id, doc]));
    const bySet = new Map(sets.map(set => [set._id, set]));
    const results: RetrievedDocumentChunk[] = [], seen = new Set<string>();
    for (const hit of ranked) {
      const row = byRow.get(hit._id), doc = row && byParent.get(row.documentId), set = doc && bySet.get(doc.chunkSetId);
      if (!row || !doc || !set || String(row.tenantId) !== String(tenantId) || String(doc.tenantId) !== String(tenantId) ||
          String(set.tenantId) !== String(tenantId) || String(row.appId) !== String(doc.appId) || String(set.appId) !== String(doc.appId) ||
          !request.appIds.includes(String(doc.appId)) || (request.documentIds && !request.documentIds.includes(doc._id)) ||
          doc.state !== 'chunked' || !hasPublishedEmbedding(doc, profileId) ||
          row.chunkSetId !== doc.chunkSetId || set.documentId !== doc._id || row.revision !== doc.revision || set.revision !== doc.revision ||
          row.sourceSha256 !== doc.sha256 || set.sourceSha256 !== doc.sha256 || doc.extractionProfile !== EXTRACTION_PROFILE ||
          set.profile !== EXTRACTION_PROFILE || !Number.isSafeInteger(row.chunkOrdinal) || row.chunkOrdinal < 0 ||
          !Array.isArray(set.chunks) || set.chunks.length > EXTRACTION_LIMITS.chunks) continue;
      const chunk = set.chunks[row.chunkOrdinal];
      if (!chunk || chunk.ordinal !== row.chunkOrdinal || typeof chunk.text !== 'string' || !chunk.text.trim() ||
          Buffer.byteLength(chunk.text) > EXTRACTION_LIMITS.chunkBytes || typeof doc.filename !== 'string' || doc.filename.length > 180 ||
          row.chunkSha256 !== chunk.sha256 || createHash('sha256').update(chunk.text).digest('hex') !== chunk.sha256) continue;
      try {
        if (row.inputHash !== documentEmbeddingInput(chunk.text).inputHash || row._id !== hash('document-vector-v1', String(tenantId),
          String(doc.appId), doc._id, doc.chunkSetId, chunk.ordinal, profileId)) continue;
      } catch { continue; }
      if (seen.has(row._id)) continue;
      seen.add(row._id);
      results.push({ documentId: doc._id, appId: String(doc.appId), filename: doc.filename, text: chunk.text, score: hit.score,
        source: { documentId: doc._id, revision: doc.revision, chunkSetId: doc.chunkSetId, chunkOrdinal: chunk.ordinal,
          ...(Number.isSafeInteger(chunk.page) && chunk.page > 0 && chunk.page <= EXTRACTION_LIMITS.pages ? { page: chunk.page } : {}),
          ...(typeof chunk.heading === 'string' && chunk.heading.length <= 300 ? { heading: chunk.heading } : {}) } });
      if (results.length >= settings.finalLimit) break;
    }
    // Catch cancellation/reindexing during hydration too; no result-text cache.
    const current = results.length ? await KnowledgeDocumentModel.find({ tenantId, appId: { $in: apps }, state: 'chunked',
      $and: [publishedEmbeddingFilter(profileId), { $or: results.map(result => ({ _id: result.documentId,
        chunkSetId: result.source.chunkSetId, revision: result.source.revision, sha256: byParent.get(result.documentId)!.sha256 })) }],
    }).select({ _id: 1 }).maxTimeMS(500).lean() : [];
    const owner = await UserModel.findOne({ _id: tenantId, uid: actorUid }).select({ 'apps._id': 1 }).maxTimeMS(500).lean();
    if (!ownsAll(owner, request.appIds) || process.env.AI_DOCUMENT_SEARCH_ENABLED !== 'true') throw new RequestError('App access denied', 403);
    const active = new Set(current.map(doc => doc._id));
    return results.filter(result => active.has(result.documentId));
  } catch (error) {
    if (error instanceof RequestError || error instanceof AIError) throw error;
    throw new RequestError('Document search is unavailable', 503);
  }
}
