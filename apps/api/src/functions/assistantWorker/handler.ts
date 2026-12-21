import { connectDB } from '@libs/utilities/db';
import { workAssistant } from '@libs/assistant/runs';
export const main = async (event: unknown, context: { getRemainingTimeInMillis(): number; callbackWaitsForEmptyEventLoop: boolean }) => {
  context.callbackWaitsForEmptyEventLoop = false;
  if (process.env.AI_ASSISTANT_ENABLED !== 'true' || typeof event !== 'object' || event === null ||
      Object.keys(event).sort().join(',') !== 'runId,type' || (event as any).type !== 'assistant.work' || !/^[a-f0-9]{64}$/.test((event as any).runId)) return;
  await connectDB();
  await workAssistant((event as any).runId, Date.now() + Math.min(100000, context.getRemainingTimeInMillis() - 5000));
};
