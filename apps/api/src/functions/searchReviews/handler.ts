import type { Context } from 'aws-lambda';
import { formatErrorResponse, formatJSONResponse } from '@libs/api-gateway';
import { middyfy } from '@libs/lambda';
import { connectDB } from '@libs/utilities/db';
import { authenticateSession, RequestError } from '@libs/security/auth';
import { AIError } from '@libs/ai/errors';
import { searchReviews, SearchReviewsSchema } from '@libs/search/search-reviews';
import { searchDocuments, SearchDocumentsSchema } from '@libs/search/search-documents';

const handler = async (event: { resource?: string; body?: unknown; headers?: Record<string, string | undefined> }, context: Context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  const deadlineAt = Date.now() + (context.getRemainingTimeInMillis?.() || 28000) - 1500;
  let response;
  try {
    const uid = await authenticateSession(event.headers);
    let body = event.body;
    if (typeof body === 'string') {
      if (Buffer.byteLength(body, 'utf8') > 8192) throw new RequestError('Search request is too large', 413);
      try { body = JSON.parse(body); } catch { throw new RequestError('Invalid JSON request', 400); }
    }
    // Parse explicitly after authentication: never expose parser internals or
    // connect to the database for malformed inputs, tenant overrides, or vectors.
    // API Gateway supplies resource; request bodies cannot select a service or
    // inject tenant/vector arguments. Reuse the existing authenticated Lambda.
    const documents = event.resource === '/search-documents';
    const parsed = (documents ? SearchDocumentsSchema : SearchReviewsSchema).safeParse(body);
    if (!parsed.success) throw new RequestError('Invalid semantic search request', 400);
    await connectDB();
    response = formatJSONResponse(await (documents ? searchDocuments : searchReviews)(uid, parsed.data, deadlineAt));
  } catch (error) {
    let safe = error instanceof RequestError ? error : new RequestError('Semantic search is unavailable', 503);
    if (error instanceof AIError && error.code === 'AI_QUOTA_EXCEEDED') safe = new RequestError('AI search limit reached', 429);
    if (error instanceof AIError && error.code === 'AI_INVALID_INPUT') safe = new RequestError('Invalid search question', 400);
    console.error('semantic_search_failed', { statusCode: safe.statusCode });
    response = formatErrorResponse(safe);
  }
  return { ...response, headers: { ...response.headers, 'Cache-Control': 'no-store' } };
};

// This handler parses JSON itself so authentication precedes parsing/validation.
export const main = middyfy(handler);
