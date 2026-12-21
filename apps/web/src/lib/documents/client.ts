import { documentError, fileMetadata, UploadRequest, parseUploadGrant, parseDocumentAck, parseDocumentList,
  parseDocumentSearch, ProcessingRequest, parseProcessingRequest } from './contract';

export class DocumentActionError extends Error {}

async function json(path: string, method: string, signal: AbortSignal, body?: unknown) {
  const response = await fetch(`/api/documents${path}`, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw new DocumentActionError(documentError(response.status));
  return response.json() as Promise<unknown>;
}
export async function loadDocuments(appId: string, signal: AbortSignal) {
  const result = parseDocumentList(await json(`?appId=${encodeURIComponent(appId)}`, 'GET', signal), appId);
  if (!result) throw new DocumentActionError(documentError(503)); return result;
}
export async function uploadDocument(appId: string, file: File, signal: AbortSignal) {
  const metadata = fileMetadata(file.name, file.size);
  if (!metadata) throw new DocumentActionError('Choose a PDF, TXT or Markdown file between 1 byte and 5 MiB.');
  const bytes = await file.arrayBuffer(), digest = await crypto.subtle.digest('SHA-256', bytes);
  if (signal.aborted) throw new DocumentActionError('Upload interrupted.');
  const input: UploadRequest = { ...metadata, appId, sha256: Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('') };
  const grant = parseUploadGrant(await json('', 'POST', signal, input), input);
  if (!grant) throw new DocumentActionError(documentError(503));
  // Binary goes directly to the validated S3 grant. Never send app cookies,
  // gateway keys or session headers to S3; never follow redirects or auto-retry.
  const result = await fetch(grant.upload.url, { method: 'PUT', body: file, headers: grant.upload.headers,
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal });
  if (!result.ok) throw new DocumentActionError('Upload could not finish. Refresh status before retrying; you can remove an unfinished draft.');
  return completeUpload(grant.documentId, signal);
}
export async function completeUpload(id: string, signal: AbortSignal) {
  const result = parseDocumentAck(await json(`/${id}/complete`, 'POST', signal, {}), id);
  if (!result) throw new DocumentActionError(documentError(503)); return result;
}
export async function removeDocument(id: string, signal: AbortSignal) {
  const result = parseDocumentAck(await json(`/${id}`, 'DELETE', signal), id);
  if (!result || !['cancel_requested', 'cancelled'].includes(result.state)) throw new DocumentActionError(documentError(503)); return result;
}
export async function processDocument(id: string, input: ProcessingRequest, signal: AbortSignal) {
  if (!parseProcessingRequest(input)) throw new DocumentActionError(documentError(400));
  const result = parseDocumentAck(await json(`/${id}/process`, 'POST', signal, input), id, input);
  if (!result) throw new DocumentActionError(documentError(503)); return result;
}
export async function searchDocuments(appId: string, query: string, signal: AbortSignal) {
  const result = parseDocumentSearch(await json('/search', 'POST', signal, { appIds: [appId], query }), [appId]);
  if (!result) throw new DocumentActionError(documentError(503)); return result;
}
