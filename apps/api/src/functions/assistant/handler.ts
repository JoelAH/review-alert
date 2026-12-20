import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import { middyfy } from '@libs/lambda';
import { connectDB } from '@libs/utilities/db';
import { authenticateSession, RequestError } from '@libs/security/auth';
import { formatJSONResponse, formatErrorResponse } from '@libs/api-gateway';
import { readAssistant, submitAssistant } from '@libs/assistant/runs';

const handler = async (event: { httpMethod?: string; body?: unknown; headers?: Record<string, string>; pathParameters?: { runId?: string } }, context: { callbackWaitsForEmptyEventLoop: boolean }) => {
  context.callbackWaitsForEmptyEventLoop = false;
  try {
    const uid = await authenticateSession(event.headers);
    let input = event.body;
    if (typeof input === 'string') {
      if (Buffer.byteLength(input) > 8192) throw new RequestError('Assistant request too large', 413);
      try { input = JSON.parse(input); } catch { throw new RequestError('Invalid JSON', 400); }
    }
    await connectDB();
    let result: unknown;
    if (event.httpMethod === 'GET') result = await readAssistant(uid, event.pathParameters?.runId || '');
    else if (event.httpMethod === 'POST') {
      const run = await submitAssistant(uid, input);
      if (run.dispatch && process.env.ASSISTANT_WORKER_FUNCTION) {
        const client = new LambdaClient({ maxAttempts: 1 });
        try {
          await client.send(new InvokeCommand({ FunctionName: process.env.ASSISTANT_WORKER_FUNCTION, InvocationType: 'Event',
            Payload: Buffer.from(JSON.stringify({ type: 'assistant.work', runId: run.runId })) }), { abortSignal: AbortSignal.timeout(3000) });
        } catch { console.warn('assistant_dispatch_uncertain'); } // Durable queue + same-run replay protection.
        finally { client.destroy(); }
      }
      result = { statusCode: 202, runId: run.runId, status: run.status };
    } else throw new RequestError('Unknown assistant operation', 404);
    const response = formatJSONResponse(result as Record<string, unknown>);
    return { ...response, headers: { ...response.headers, 'Cache-Control': 'no-store' } };
  } catch (error) { return { ...formatErrorResponse(error instanceof RequestError ? error : new RequestError('Assistant is unavailable', 503)), headers: { 'Cache-Control': 'no-store' } }; }
};
export const main = middyfy(handler);
