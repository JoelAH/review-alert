import { backfillReviewPage } from '../libs/jobs/backfill';
import { connectDB } from '../libs/utilities/db';
import mongoose from 'mongoose';

async function main() {
  const [tenantId, appId] = process.argv.slice(2);
  if (process.argv.length !== 4 || process.env.AI_BACKFILL_ENABLED !== 'true') throw new Error('BACKFILL_DISABLED');
  try {
    await connectDB();
    console.log(await backfillReviewPage(tenantId, appId));
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(() => { console.error('Backfill failed; inspect configuration and safe pipeline logs.'); process.exitCode = 1; });
