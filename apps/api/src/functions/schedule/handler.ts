import type { ScheduledHandler } from 'aws-lambda';
import { connectDB } from '@libs/utilities/db';
import { processApps } from './process';

export const main: ScheduledHandler = async (_event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;

  try{
    await connectDB();
    await processApps();
  }
  catch (err) {
    console.error('Scheduled review processing failed');
    throw err;
  }
};
