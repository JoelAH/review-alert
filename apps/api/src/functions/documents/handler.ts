import type { Context } from 'aws-lambda';
import { middyfy } from '@libs/lambda';
import { formatErrorResponse, formatJSONResponse } from '@libs/api-gateway';
import { authenticateSession, RequestError } from '@libs/security/auth';
import { connectDB } from '@libs/utilities/db';
import { UploadStartSchema, startDocumentUpload, completeDocumentUpload, cancelDocumentUpload, listDocuments } from '@libs/documents/uploads';
import { DocumentProcessingSchema, requestDocumentProcessing } from '@libs/documents/recovery';

const handler = async (event: { resource?: string; httpMethod?: string; body?: unknown; headers?: Record<string, string | undefined>;
  pathParameters?: { documentId?: string }; queryStringParameters?: { appId?: string } }, context: Context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  let response;
  try {
    const uid = await authenticateSession(event.headers);
    const processing = event.resource === '/documents/{documentId}/process' && event.httpMethod === 'POST';
    if (processing && process.env.DOCUMENT_RECOVERY_ENABLED !== 'true') throw new RequestError('Document recovery is disabled', 503);
    if (!processing && process.env.DOCUMENT_UPLOADS_ENABLED !== 'true' && !['GET', 'DELETE'].includes(event.httpMethod || '')) throw new RequestError('Document uploads are disabled', 503);
    const id = event.pathParameters?.documentId;
    if (id && !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id)) throw new RequestError('Invalid document ID', 400);
    if (processing && !id) throw new RequestError('Invalid document ID', 400);
    let input: unknown;
    if (event.httpMethod === 'POST' && (!id || processing)) {
      input = event.body;
      if (typeof input === 'string') {
        if (Buffer.byteLength(input) > 4096) throw new RequestError('Document metadata is too large', 413);
        try { input = JSON.parse(input); } catch { throw new RequestError('Invalid JSON metadata', 400); }
      }
      if (!(processing ? DocumentProcessingSchema : UploadStartSchema).safeParse(input).success) throw new RequestError('Invalid document metadata', 400);
    } else if (event.body && event.body !== '{}') {
      throw new RequestError('This document operation accepts no body', 400);
    }
    await connectDB();
    if (processing) response = formatJSONResponse(await requestDocumentProcessing(uid, id!, input));
    else if (event.httpMethod === 'POST' && !id) response = formatJSONResponse(await startDocumentUpload(uid, input));
    else if (event.httpMethod === 'POST' && id) response = formatJSONResponse(await completeDocumentUpload(uid, id));
    else if (event.httpMethod === 'DELETE' && id) response = formatJSONResponse(await cancelDocumentUpload(uid, id));
    else if (event.httpMethod === 'GET' && !id) response = formatJSONResponse(await listDocuments(uid, event.queryStringParameters?.appId || ''));
    else throw new RequestError('Unknown document operation', 404);
  } catch (error) {
    const safe = error instanceof RequestError ? error : new RequestError('Document storage is unavailable', 503);
    console.error('document_request_failed', { statusCode: safe.statusCode });
    response = formatErrorResponse(safe);
  }
  return { ...response, headers: { ...response.headers, 'Cache-Control': 'no-store' } };
};
export const main = middyfy(handler);
