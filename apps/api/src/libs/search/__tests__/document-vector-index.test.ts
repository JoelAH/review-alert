const listIndexes = jest.fn();
jest.mock('@libs/models/knowledge-document', () => ({ DocumentVectorModel: { collection: { listSearchIndexes: listIndexes } } }));
const { documentVectorIndexDefinition, matchesDocumentVectorIndex, assertDocumentIndexReady, DOCUMENT_VECTOR_INDEX } = require('../document-vector-index');
const result = (rows: unknown[]) => ({ toArray: async () => rows });
beforeEach(() => listIndexes.mockReset());
it('defines cosine vectors and every tenant/app/profile/document prefilter without side effects', () => {
  const definition = documentVectorIndexDefinition();
  expect(definition.fields[0]).toEqual({ type: 'vector', path: 'vector', numDimensions: 512, similarity: 'cosine' });
  expect(matchesDocumentVectorIndex(definition)).toBe(true);
  for (const field of ['tenantId', 'appId', 'profileId', 'documentId']) {
    expect(matchesDocumentVectorIndex({ fields: definition.fields.filter((f: any) => f.path !== field) })).toBe(false);
  }
  expect(matchesDocumentVectorIndex({ fields: [{ type: 'vector', path: 'vector', numDimensions: 1536, similarity: 'cosine' }] })).toBe(false);
  expect(listIndexes).not.toHaveBeenCalled();
});
it('requires a queryable READY vector index with matching dimensions/filter fields', async () => {
  const ready = { name: DOCUMENT_VECTOR_INDEX, type: 'vectorSearch', status: 'READY', queryable: true, latestDefinition: documentVectorIndexDefinition() };
  listIndexes.mockReturnValue(result([ready])); await expect(assertDocumentIndexReady()).resolves.toBeUndefined();
  for (const row of [{ ...ready, queryable: false }, { ...ready, type: 'search' }, { ...ready, latestDefinition: {} }, { ...ready, status: 'BUILDING' }]) {
    listIndexes.mockReturnValue(result([row])); await expect(assertDocumentIndexReady()).rejects.toMatchObject({ statusCode: 503 });
  }
  listIndexes.mockReturnValue(result([])); await expect(assertDocumentIndexReady()).rejects.toMatchObject({ statusCode: 503 });
});
it('sanitizes index inspection errors and never creates or changes indexes', async () => {
  listIndexes.mockImplementation(() => { throw new Error('credentials in private URL'); });
  await expect(assertDocumentIndexReady()).rejects.toMatchObject({ message: 'Document search is unavailable' });
});
export {};
