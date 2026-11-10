import mongoose from 'mongoose';
import { reviewVectorIndexDefinition } from '../libs/search/vector-index';
import { inspectVectorReadiness } from '../libs/search/readiness';

export function diagnosticSettings(env = process.env) {
  if (env.AI_SEARCH_DIAGNOSTIC_ENABLED !== 'true' || !env.AI_SEARCH_DIAGNOSTIC_DB_URI) throw new Error('DIAGNOSTIC_DISABLED');
  const uri = new URL(env.AI_SEARCH_DIAGNOSTIC_DB_URI);
  if (!['mongodb:', 'mongodb+srv:'].includes(uri.protocol) || !/^\/[A-Za-z0-9_-]+$/.test(uri.pathname)) throw new Error('EXPLICIT_DATABASE_REQUIRED');
  const raw = env.AI_EMBEDDING_MAX_DB_BYTES;
  const maxDbBytes = raw ? Number(raw) : undefined;
  if (raw && (!/^\d+$/.test(raw) || !Number.isSafeInteger(maxDbBytes) || maxDbBytes < 1)) throw new Error('INVALID_DB_BUDGET');
  return { uri: env.AI_SEARCH_DIAGNOSTIC_DB_URI, maxDbBytes };
}

export async function main(args = process.argv.slice(2)) {
  if (!args.length || (args.length === 1 && args[0] === '--definition')) {
    const definition = reviewVectorIndexDefinition();
    console.log(JSON.stringify(definition, null, 2));
    return definition;
  }
  if (args.length !== 1 || args[0] !== '--check') throw new Error('INVALID_ARGUMENTS');
  const settings = diagnosticSettings();
  const connection = mongoose.createConnection(settings.uri, { autoCreate: false, autoIndex: false,
    serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 3000 });
  try {
    await connection.asPromise();
    const report = await inspectVectorReadiness(connection.db!, settings.maxDbBytes);
    console.log(JSON.stringify(report, null, 2));
    return report;
  } finally { await connection.close(); }
}

if (require.main === module) main().catch(() => {
  console.error('Vector setup check failed. Check explicit diagnostic configuration and database permissions. No raw connection errors are printed.');
  process.exitCode = 1;
});
