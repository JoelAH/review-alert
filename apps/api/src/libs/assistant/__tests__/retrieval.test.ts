const authorize = jest.fn(), authorizeReviews = jest.fn(), authorizeDocs = jest.fn(), reviews = jest.fn(), docs = jest.fn(), embed = jest.fn();
const reviewExists = jest.fn(), docExists = jest.fn();
jest.mock('../access', () => ({ authorizeAssistant: authorize }));
jest.mock('../../models/review-pipeline', () => ({ AIEvidenceModel: { exists: reviewExists, collection: { listSearchIndexes: () => ({ toArray: async () => [{ name: 'review_evidence_vector_v1', queryable: true, status: 'READY' }] }) } } }));
jest.mock('../../models/knowledge-document', () => ({ KnowledgeDocumentModel: { exists: docExists } }));
jest.mock('../../search/retrieve-reviews', () => ({ authorizeReviewSearch: authorizeReviews, retrieveReviews: reviews }));
jest.mock('../../search/retrieve-documents', () => ({ authorizeDocumentSearch: authorizeDocs, retrieveDocuments: docs }));
jest.mock('../../search/document-vector-index', () => ({ assertDocumentIndexReady: async () => {} }));
jest.mock('../../search/vector-index', () => ({ REVIEW_VECTOR_INDEX: 'review_evidence_vector_v1', matchesReviewVectorIndex: () => true }));
jest.mock('../../search/query-embedding', () => ({ prepareSearchQuery: query => ({ text: query }), embedSearchQuery: embed }));
const { gatherAssistantEvidence } = require('../retrieval');
const app = 'a'.repeat(24), request = { appIds: [app], question: 'login', includeDocuments: true };
beforeEach(() => {
  for (const fn of [authorize, authorizeReviews, authorizeDocs]) fn.mockReset().mockResolvedValue('b'.repeat(24));
  reviewExists.mockReset().mockReturnValue({ maxTimeMS: async () => ({}) }); docExists.mockReset().mockReturnValue({ maxTimeMS: async () => ({}) });
  embed.mockReset().mockResolvedValue({ vector: Array(512).fill(0.1) });
  reviews.mockReset().mockResolvedValue([{ appId: app, reviewId: 'c'.repeat(24), text: 'Login fails. Contact private@example.com' }]);
  docs.mockReset().mockResolvedValue([{ appId: app, filename: 'Guide.md', text: 'Connect before login.', source: { documentId: '11111111-1111-4111-8111-111111111111', chunkSetId: '22222222-2222-4222-8222-222222222222', revision: 1, chunkOrdinal: 0 } }]);
});
it('shares one query vector across existing scoped retrievers and strips sensitive source text', async () => {
  const result = await gatherAssistantEvidence('owner', request, Date.now() + 60000);
  expect(result.evidence).toHaveLength(2); expect(JSON.stringify(result.evidence)).not.toContain('private@example.com');
  expect(embed).toHaveBeenCalledTimes(1); expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(embed.mock.invocationCallOrder[0]);
  expect(await result.revalidate()).toBe(true); expect(embed).toHaveBeenCalledTimes(1);
  expect(reviews.mock.calls[0][1].appIds).toEqual([app]); expect(docs.mock.calls[0][1].queryVector).toHaveLength(512);
});
it('does not spend when there is no eligible evidence or ownership fails', async () => {
  reviewExists.mockReturnValue({ maxTimeMS: async () => null }); docExists.mockReturnValue({ maxTimeMS: async () => null });
  expect((await gatherAssistantEvidence('owner', request, Date.now() + 60000)).evidence).toEqual([]); expect(embed).not.toHaveBeenCalled();
  authorize.mockRejectedValueOnce(new Error('foreign scope'));
  await expect(gatherAssistantEvidence('owner', request, Date.now() + 60000)).rejects.toThrow('foreign scope'); expect(embed).not.toHaveBeenCalled();
});
it('revalidates live evidence before publication and refuses removed or changed sources', async () => {
  const result = await gatherAssistantEvidence('owner', request, Date.now() + 60000);
  docs.mockResolvedValue([]); expect(await result.revalidate()).toBe(false);
});
export {};
