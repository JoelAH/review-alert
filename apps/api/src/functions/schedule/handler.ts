import type { ScheduledHandler } from 'aws-lambda';
import { connectDB } from '@libs/utilities/db';
import { processApps } from './process';
import { pruneRemovedAppVectors } from '@libs/jobs/index-cleanup';
import { pruneUsage } from '@libs/ai/usage';
import { pruneAIRuns } from '@libs/ai/run-history';
import { cleanupDocumentUploads } from '@libs/documents/cleanup';
import { processDocumentExtractions } from '@libs/documents/ingestion';
import { processDocumentEmbeddings } from '@libs/documents/embeddings';
import { reconcileAssistantRuns } from '@libs/assistant/runs';

export const main: ScheduledHandler = async (_event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;

  try{
    await connectDB();
    try { await reconcileAssistantRuns(Date.now() + 100000); } catch { console.error('Assistant reconciliation failed'); }
    if ((context.getRemainingTimeInMillis?.() ?? 900000) > 60000) {
      try { await pruneRemovedAppVectors(); } catch { console.error('Removed app vector cleanup failed'); }
    }
    try { await pruneUsage(); } catch { console.error('Usage cleanup failed'); }
    try { await pruneAIRuns(); } catch { console.error('AI run history cleanup failed'); }
    try { await cleanupDocumentUploads(Date.now() + 10000); } catch { console.error('Document cleanup failed'); }
    // Preserve time for the existing review collector. Extraction has its own
    // flag and a bounded batch; deployments do not enable it automatically.
    const remaining = context.getRemainingTimeInMillis?.() || 900000;
    if (remaining > 100000) {
      try { await processDocumentExtractions(Date.now() + Math.min(95000, remaining - 10000)); }
      catch { console.error('Document extraction failed'); }
    }
    const afterExtraction = context.getRemainingTimeInMillis?.() || 900000;
    if (afterExtraction > 60000) {
      try { await processDocumentEmbeddings(Date.now() + Math.min(55000, afterExtraction - 10000)); }
      catch { console.error('Document embedding batch failed'); }
    }
    await processApps(Date.now() + (context.getRemainingTimeInMillis?.() || 900000) - 2000);
  }
  catch (err) {
    console.error('Scheduled review processing failed');
    throw err;
  }
};
