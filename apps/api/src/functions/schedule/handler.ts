import type { ScheduledHandler } from 'aws-lambda';
import { connectDB } from '@libs/utilities/db';
import { processApps } from './process';
import { pruneUsage } from '@libs/ai/usage';
import { pruneAIRuns } from '@libs/ai/run-history';

export const main: ScheduledHandler = async (_event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;

  try{
    await connectDB();
    try { await pruneUsage(); } catch { console.error('Usage cleanup failed'); }
    try { await pruneAIRuns(); } catch { console.error('AI run history cleanup failed'); }
    await processApps(Date.now() + (context.getRemainingTimeInMillis?.() || 900000) - 2000);
  }
  catch (err) {
    console.error('Scheduled review processing failed');
    throw err;
  }
};
