import { formatErrorResponse, formatJSONResponse } from '@libs/api-gateway';
import { middyfy } from '@libs/lambda';
import schema from './schema';
import { update } from './update';
import { Context } from 'aws-lambda';
import { connectDB } from '@libs/utilities/db';
import { authenticateSession, RequestError } from '@libs/security/auth';

interface UpdateRequest {
    body: { ids: string[] };
    headers?: Record<string, string | undefined>;
}

const handler = async (event: UpdateRequest, context: Context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  try{
    const uid = await authenticateSession(event.headers);
    await connectDB();
    const deadlineAt = Date.now() + (context.getRemainingTimeInMillis?.() || 28000) - 1500;
    return formatJSONResponse(await update(event.body?.ids, uid, deadlineAt));
  }
  catch (err) {
    const safe = err instanceof RequestError ? err : new RequestError('Review collection failed', 500);
    console.error('review_collection_failed', { statusCode: safe.statusCode });
    return formatErrorResponse(safe)
  }
};

export const main = middyfy(handler, schema);
