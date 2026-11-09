import type { ScheduledHandler } from 'aws-lambda';
import { connectDB } from '@libs/utilities/db';
import { processApps } from './process';
import { pruneUsage } from '@libs/ai/usage';

export const main: ScheduledHandler = async (_event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;

  try{
    await connectDB();
    try { await pruneUsage(); } catch { console.error('Usage cleanup failed'); }
    await processApps(Date.now() + (context.getRemainingTimeInMillis?.() || 900000) - 2000);
  }
  catch (err) {
    console.error('Scheduled review processing failed');
    throw err;
  }
};
