// Browser-safe DTOs. No backend imports, provider SDKs or credentials.
export const documentIdPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;
export const appIdPattern = /^[a-f\d]{24}$/;
export const documentStates = ['pending_upload', 'validating', 'uploaded_unverified', 'extracting', 'chunked', 'extraction_failed', 'failed', 'cancel_requested', 'cancelled'];
const embeddingStates = ['pending', 'leased', 'calling', 'embedded', 'deferred', 'uncertain', 'failed', 'approval_required'];
export type ProductDocument = { documentId: string; appId: string; filename: string; contentType: string; sizeBytes: number;
  state: string; createdAt: string; processingVersion: number; hasPublishedEmbeddings: boolean; embeddingStatus?: string; embeddingCacheOnly?: boolean };
export type ProcessingRequest = { requestId: string; expectedVersion: number; operation: 'retry-extraction' | 'resume-embeddings' | 'reindex'; allowPaidEmbeddingCalls: boolean };
export type UploadRequest = { appId: string; filename: string; contentType: string; sizeBytes: number; sha256: string };
export type UploadGrant = { documentId: string; appId: string; state: 'pending_upload'; uploadExpiresAt: string;
  upload: { method: 'PUT'; url: string; headers: Record<string, string>; sizeBytes: number } };
export type DocumentHit = { documentId: string; appId: string; filename: string; text: string;
  source: { documentId: string; revision: number; chunkSetId: string; chunkOrdinal: number; page?: number; heading?: string } };
export type DocumentSearch = { chunks: DocumentHit[]; mode: 'semantic'; complete: false };
export const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, any>, allowed: string[]) => Object.keys(v).every(key => allowed.includes(key));
const integer = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const filename = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 180 && !/[\/\\\u0000-\u001f\u007f]/.test(v);
export function fileMetadata(name: string, size: number) {
  if (!filename(name) || !integer(size, 1, 5 * 1024 * 1024)) return null;
  if (!name.slice(0, name.lastIndexOf('.')).replace(/\./g, '').trim()) return null;
  const extension = /^.+\.(pdf|txt|md)$/i.exec(name)?.[1].toLowerCase();
  const contentType = extension === 'pdf' ? 'application/pdf' : extension === 'txt' ? 'text/plain' : extension === 'md' ? 'text/markdown' : null;
  return contentType ? { filename: name, sizeBytes: size, contentType } : null;
}
export function parseUploadRequest(v: unknown): UploadRequest | null {
  if (!record(v) || !keys(v, ['appId', 'filename', 'contentType', 'sizeBytes', 'sha256']) || !appIdPattern.test(v.appId) ||
      typeof v.sha256 !== 'string' || !/^[a-f\d]{64}$/.test(v.sha256)) return null;
  const metadata = typeof v.filename === 'string' ? fileMetadata(v.filename, v.sizeBytes) : null;
  return metadata && v.contentType === metadata.contentType ? { ...metadata, appId: v.appId, sha256: v.sha256 } : null;
}
export function parseProcessingRequest(v: unknown): ProcessingRequest | null {
  if (!record(v) || !keys(v, ['requestId', 'expectedVersion', 'operation', 'allowPaidEmbeddingCalls']) || !documentIdPattern.test(v.requestId) ||
      !integer(v.expectedVersion, 0, 99) || !['retry-extraction', 'resume-embeddings', 'reindex'].includes(v.operation) ||
      (v.allowPaidEmbeddingCalls !== undefined && typeof v.allowPaidEmbeddingCalls !== 'boolean')) return null;
  return { requestId: v.requestId, expectedVersion: v.expectedVersion, operation: v.operation, allowPaidEmbeddingCalls: v.allowPaidEmbeddingCalls === true };
}
export function parseDocumentList(v: unknown, appId: string): ProductDocument[] | null {
  if (!record(v) || !Array.isArray(v.documents) || v.documents.length > 50) return null;
  const seen = new Set<string>(), docs: ProductDocument[] = [];
  for (const d of v.documents) {
    if (!record(d) || !documentIdPattern.test(d.documentId) || seen.has(d.documentId) || d.appId !== appId || !filename(d.filename) ||
        !['application/pdf', 'text/plain', 'text/markdown'].includes(d.contentType) || !integer(d.sizeBytes, 1, 5 * 1024 * 1024) ||
        !documentStates.includes(d.state) || typeof d.createdAt !== 'string' || !Number.isFinite(Date.parse(d.createdAt)) ||
        !integer(d.processingVersion, 0, 100) || typeof d.hasPublishedEmbeddings !== 'boolean' ||
        (d.embeddingStatus !== undefined && !embeddingStates.includes(d.embeddingStatus)) ||
        (d.embeddingCacheOnly !== undefined && typeof d.embeddingCacheOnly !== 'boolean')) return null;
    seen.add(d.documentId);
    docs.push({ documentId: d.documentId, appId, filename: d.filename, contentType: d.contentType, sizeBytes: d.sizeBytes,
      state: d.state, createdAt: d.createdAt, processingVersion: d.processingVersion, hasPublishedEmbeddings: d.hasPublishedEmbeddings,
      ...(d.embeddingStatus ? { embeddingStatus: d.embeddingStatus } : {}),
      ...(d.embeddingCacheOnly !== undefined ? { embeddingCacheOnly: d.embeddingCacheOnly } : {}) });
  }
  return docs;
}
export function parseDocumentSearchRequest(v: unknown): { appIds: string[]; query: string } | null {
  if (!record(v) || !keys(v, ['appIds', 'query']) || !Array.isArray(v.appIds) || !integer(v.appIds.length, 1, 50) ||
      !v.appIds.every((id: unknown) => typeof id === 'string' && appIdPattern.test(id)) || new Set(v.appIds).size !== v.appIds.length ||
      typeof v.query !== 'string' || !v.query.trim() || v.query.trim().length > 1000 || new TextEncoder().encode(v.query.trim()).length + 16 > 2048) return null;
  return { appIds: v.appIds, query: v.query.trim() };
}
export function parseDocumentSearch(v: unknown, appIds: string[]): DocumentSearch | null {
  if (!record(v) || v.mode !== 'semantic' || v.complete !== false || !Array.isArray(v.chunks) || v.chunks.length > 4) return null;
  const chunks: DocumentHit[] = [], seen = new Set<string>();
  for (const c of v.chunks) {
    if (!record(c) || !documentIdPattern.test(c.documentId) || !appIds.includes(c.appId) || !filename(c.filename) ||
        typeof c.text !== 'string' || !c.text.trim() || new TextEncoder().encode(c.text).length > 2000 || !record(c.source)) return null;
    const s = c.source;
    if (s.documentId !== c.documentId || !documentIdPattern.test(s.chunkSetId) || !integer(s.revision, 1, 1000000) || !integer(s.chunkOrdinal, 0, 299) ||
        (s.page !== undefined && !integer(s.page, 1, 100)) || (s.heading !== undefined && (typeof s.heading !== 'string' || s.heading.length > 300))) return null;
    const key = `${c.documentId}:${s.chunkSetId}:${s.chunkOrdinal}`;
    if (seen.has(key)) return null; seen.add(key);
    chunks.push({ documentId: c.documentId, appId: c.appId, filename: c.filename, text: c.text,
      source: { documentId: s.documentId, revision: s.revision, chunkSetId: s.chunkSetId, chunkOrdinal: s.chunkOrdinal,
        ...(s.page !== undefined ? { page: s.page } : {}), ...(s.heading !== undefined ? { heading: s.heading } : {}) } });
  }
  return { chunks, mode: 'semantic', complete: false };
}
export function hexChecksum(hex: string) {
  return btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16))));
}
export function parseUploadGrant(v: unknown, input: UploadRequest, bucket?: { name: string; region: string; owner: string }): UploadGrant | null {
  if (!record(v) || !documentIdPattern.test(v.documentId) || v.appId !== input.appId || v.state !== 'pending_upload' ||
      typeof v.uploadExpiresAt !== 'string' || !Number.isFinite(Date.parse(v.uploadExpiresAt)) || Date.parse(v.uploadExpiresAt) <= Date.now() ||
      Date.parse(v.uploadExpiresAt) > Date.now() + 301000 || !record(v.upload) || v.upload.method !== 'PUT' || v.upload.sizeBytes !== input.sizeBytes ||
      typeof v.upload.url !== 'string' || v.upload.url.length > 8192 || !record(v.upload.headers)) return null;
  const h = v.upload.headers;
  if (!keys(h, ['Content-Type', 'If-None-Match', 'x-amz-checksum-sha256', 'x-amz-server-side-encryption', 'x-amz-expected-bucket-owner']) ||
      h['Content-Type'] !== input.contentType || h['If-None-Match'] !== '*' || h['x-amz-checksum-sha256'] !== hexChecksum(input.sha256) ||
      h['x-amz-server-side-encryption'] !== 'AES256' || typeof h['x-amz-expected-bucket-owner'] !== 'string' || !/^\d{12}$/.test(h['x-amz-expected-bucket-owner'])) return null;
  try {
    const url = new URL(v.upload.url), expires = url.searchParams.getAll('X-Amz-Expires');
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !/^[a-z0-9-]+\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname) || expires.length !== 1 || !/^\d+$/.test(expires[0]) ||
        !integer(Number(expires[0]), 1, 300) || !new RegExp(`^/uploads/[a-f\\d]{24}/${input.appId}/${v.documentId}/source$`).test(url.pathname) ||
        (bucket && (url.hostname !== `${bucket.name}.s3.${bucket.region}.amazonaws.com` || h['x-amz-expected-bucket-owner'] !== bucket.owner))) return null;
  } catch { return null; }
  return { documentId: v.documentId, appId: input.appId, state: 'pending_upload', uploadExpiresAt: v.uploadExpiresAt,
    upload: { method: 'PUT', url: v.upload.url, sizeBytes: input.sizeBytes, headers: { ...h } } };
}
export function parseDocumentAck(v: unknown, id: string, processing?: ProcessingRequest) {
  if (!record(v) || v.documentId !== id || !documentStates.includes(v.state)) return null;
  if (processing && (v.requestId !== processing.requestId || v.processingVersion !== processing.expectedVersion + 1 ||
      v.embeddingStatus !== 'pending' || v.embeddingCacheOnly !== !processing.allowPaidEmbeddingCalls)) return null;
  return { documentId: id, state: v.state, ...(processing ? { requestId: v.requestId, processingVersion: v.processingVersion,
    embeddingStatus: v.embeddingStatus, embeddingCacheOnly: v.embeddingCacheOnly } : {}) };
}
export function documentError(status: number) {
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 403) return 'Documents are not available for the selected app or account.';
  if (status === 409) return 'Refresh document status before retrying. The document may have changed or still be processing; unsupported files need a replacement.';
  if (status === 410) return 'The upload window expired. Remove the draft and upload the file again.';
  if (status === 429) return 'Your document or AI allowance has been reached, or requests are too frequent. Try again later.';
  if (status === 400 || status === 413) return 'Check the file, question or processing choice and try again.';
  return 'Document service is unavailable. Refresh status before retrying an upload or processing request.';
}
