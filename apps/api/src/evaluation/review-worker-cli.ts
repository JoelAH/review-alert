import { processAppJobs } from '../libs/jobs/review-worker';
import { connectDB } from '../libs/utilities/db';
import mongoose from 'mongoose';

async function main() {
  const [tenantId, appId] = process.argv.slice(2);
  if (process.argv.length !== 4 || process.env.AI_WORKER_ENABLED !== 'true' ||
      ![tenantId, appId].every(x => /^[a-f\d]{24}$/i.test(x))) throw new Error('WORKER_DISABLED');
  try {
    await connectDB();
    // One bounded pass, not an unbounded daemon. No notification callback: this
    // administrative CLI only classifies/embeds and records job outcomes.
    await processAppJobs(tenantId, appId, Date.now() + 270000);
    console.log('Worker pass completed; inspect tenant-scoped ai_jobs and ai_runs.');
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(() => { console.error('Review worker failed; inspect safe pipeline logs.'); process.exitCode = 1; });
