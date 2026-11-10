import mongoose from 'mongoose';
import { positiveInteger } from '../ai/config';
import { AIError } from '../ai/errors';

// Explicit operator allocation, not an assumed Atlas tier or automatic upgrade.
export async function ensureStorageBudget(threshold: 0.7 | 0.8, incomingRows = 0) {
  const ceiling = positiveInteger('AI_EMBEDDING_MAX_DB_BYTES');
  try {
    if (!mongoose.connection.db) throw new Error('NOT_CONNECTED');
    const stats = await mongoose.connection.db.command({ dbStats: 1, scale: 1 });
    const used = stats.dataSize + stats.indexSize;
    if (!Number.isFinite(used) || used < 0) throw new Error('INVALID_STATS');
    // Headroom is conservative; dbStats is not a transactional capacity lock.
    if (used + incomingRows * 16384 >= ceiling * threshold) throw new AIError('AI_CAPACITY_LIMIT');
  } catch (error) {
    if (error instanceof AIError) throw error;
    throw new AIError('AI_USAGE_UNAVAILABLE');
  }
}
