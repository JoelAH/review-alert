import mongoose from 'mongoose';
import { diagnosticSettings } from './vector-setup-cli';
import { DOCUMENT_VECTOR_COLLECTION, DOCUMENT_VECTOR_INDEX, documentVectorIndexDefinition, matchesDocumentVectorIndex, DocumentSearchIndex } from '../libs/search/document-vector-index';

// Definition/read-only inspection only. No createSearchIndex or index mutation.
export async function main(args = process.argv.slice(2)) {
  if (!args.length || (args.length === 1 && args[0] === '--definition')) {
    const definition = documentVectorIndexDefinition();
    console.log(JSON.stringify(definition, null, 2));
    return definition;
  }
  if (args.length !== 1 || args[0] !== '--check') throw new Error('INVALID_ARGUMENTS');
  const settings = diagnosticSettings();
  const connection = mongoose.createConnection(settings.uri, { autoCreate: false, autoIndex: false,
    serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 3000 });
  try {
    await connection.asPromise();
    const indexes = await connection.db!.collection(DOCUMENT_VECTOR_COLLECTION).listSearchIndexes({ maxTimeMS: 2000 }).toArray();
    const index: DocumentSearchIndex | undefined = indexes.find(index => index.name === DOCUMENT_VECTOR_INDEX);
    const report = { collection: DOCUMENT_VECTOR_COLLECTION, indexName: DOCUMENT_VECTOR_INDEX,
      indexState: !index ? 'missing' : index.type !== 'vectorSearch' || !matchesDocumentVectorIndex(index.latestDefinition)
        ? 'definition-mismatch' : index.status === 'READY' && index.queryable === true ? 'ready' : 'not-ready',
      searchIndexesOnCollection: indexes.length,
      manualChecks: ['Confirm actual Atlas tier, remaining cluster-wide index slots and storage headroom.',
        'Index readiness is not a live retrieval or quality evaluation. No query embedding was generated.'],
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  } finally { await connection.close(); }
}
if (require.main === module) main().catch(() => {
  console.error('Document vector inspection failed. Check explicit diagnostic settings and permissions.');
  process.exitCode = 1;
});
