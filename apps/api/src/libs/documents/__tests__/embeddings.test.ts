import { createHash } from 'node:crypto';
const docs = { find: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn(), exists: jest.fn() };
const sets = { findOne: jest.fn() }, vectors = { find: jest.fn(), findOne: jest.fn(), updateOne: jest.fn(), deleteOne: jest.fn() };
const users = { find: jest.fn(), findOne: jest.fn() }, owned = jest.fn();
const reserve = jest.fn(), settle = jest.fn(), cancel = jest.fn(), capacity = jest.fn(), slot = jest.fn();
const observe = jest.fn((_context, _count, _config, work, _operation) => work((_n: number, _retry: number, call: any) => call()));
jest.mock('@libs/models/knowledge-document', () => ({ KnowledgeDocumentModel: docs, DocumentChunkSetModel: sets, DocumentVectorModel: vectors }));
jest.mock('@libs/models/user', () => ({ UserModel: users }));
jest.mock('../drafts', () => ({ ownedDocument: owned, ownsApp: (owner: any, appId: string) => owner.apps.some((a: any) => String(a._id) === appId) }));
jest.mock('@libs/ai/usage', () => ({ reserveUsage: reserve, settleUsage: settle, cancelUsage: cancel }));
jest.mock('@libs/ai/observability', () => ({ observeModelOperation: observe }));
jest.mock('@libs/jobs/storage-budget', () => ({ ensureStorageBudget: capacity }));
jest.mock('@libs/jobs/review-jobs', () => ({ claimPipelineSlot: slot }));
const { embedDocumentChunks, processDocumentEmbeddings, pruneDocumentVectors } = require('../embeddings');
const { documentEmbeddingInput, DOCUMENT_PROFILE_ID, DOCUMENT_EMBEDDING_PROFILE, hash } = require('@libs/ingestion/identity');
const { EXTRACTION_PROFILE } = require('../extraction-contract');
const { AIError } = require('@libs/ai/errors');
const tenant = '1'.repeat(24), app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const vector = Array(512).fill(0.01);
const query = (value: unknown): any => ({ select: () => query(value), sort: () => query(value), limit: () => query(value), lean: async () => value });
let original: NodeJS.ProcessEnv, doc: any, set: any, embed: jest.Mock;
function chunks(texts: string[]) {
  const rows = texts.map((text, ordinal) => ({ text, ordinal, sha256: createHash('sha256').update(text).digest('hex'), page: ordinal + 1 }));
  set = { profile: EXTRACTION_PROFILE, pageCount: texts.length, emptyPages: [], textBytes: texts.reduce((n, t) => n + Buffer.byteLength(t), 0), chunks: rows };
  doc.chunkCount = rows.length; sets.findOne.mockReturnValue(query(set));
}
beforeEach(() => {
  original = { ...process.env };
  process.env.AI_DOCUMENT_EMBEDDINGS_ENABLED = 'true'; process.env.AI_EMBEDDINGS_ENABLED = 'true';
  process.env.AI_REVIEW_JOBS_ENABLED = 'false'; process.env.AI_EMBEDDING_MAX_DB_BYTES = '400000000';
  doc = { _id: id, tenantId: tenant, appId: app, state: 'chunked', chunkSetId: 'chunk-set', revision: 1,
    sha256: '0'.repeat(64), extractionProfile: EXTRACTION_PROFILE };
  owned.mockReset().mockImplementation(async () => doc);
  docs.findOneAndUpdate.mockReset().mockImplementation(() => query(doc)); docs.find.mockReset().mockImplementation(() => query([doc]));
  docs.updateOne.mockReset().mockResolvedValue({ modifiedCount: 1 }); docs.exists.mockReset().mockResolvedValue({ _id: id });
  users.findOne.mockReset().mockReturnValue(query({ apps: [{ _id: app }] }));
  users.find.mockReset().mockReturnValue(query([{ _id: tenant, uid: 'firebase-owner', apps: [{ _id: app }] }]));
  vectors.find.mockReset().mockReturnValue(query([])); vectors.findOne.mockReset().mockReturnValue(query(null));
  vectors.updateOne.mockReset().mockResolvedValue({ modifiedCount: 1 }); vectors.deleteOne.mockReset().mockResolvedValue({});
  reserve.mockReset().mockResolvedValue({ id: 'reservation-id' }); settle.mockReset().mockResolvedValue(undefined);
  cancel.mockReset().mockResolvedValue(undefined); capacity.mockReset().mockResolvedValue(undefined); slot.mockReset().mockResolvedValue(undefined);
  observe.mockClear();
  chunks(['Login fixed in version 2.4']);
  embed = jest.fn().mockImplementation(async (texts: string[]) => ({ vectors: texts.map(() => vector), usage: { inputTokens: 10, outputTokens: 0 } }));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { process.env = original; });
const run = () => embedDocumentChunks('firebase-owner', id, Date.now() + 55000, embed);
it('is disabled independently of review ingestion and touches no DB or provider', async () => {
  process.env.AI_DOCUMENT_EMBEDDINGS_ENABLED = 'false';
  await expect(run()).rejects.toMatchObject({ code: 'AI_DISABLED' });
  await processDocumentEmbeddings(Date.now() + 55000);
  expect(owned).not.toHaveBeenCalled(); expect(users.find).not.toHaveBeenCalled(); expect(embed).not.toHaveBeenCalled();
});
it('requires explicit storage and usage configuration before processing', async () => {
  delete process.env.AI_EMBEDDING_MAX_DB_BYTES;
  await expect(run()).rejects.toMatchObject({ code: 'AI_CONFIGURATION' });
  expect(owned).not.toHaveBeenCalled(); expect(embed).not.toHaveBeenCalled();
});
it('enforces owner allowlisting and application authorization before processing', async () => {
  process.env.AI_OWNER_UIDS = 'other-owner';
  await expect(run()).rejects.toMatchObject({ code: 'AI_DISABLED' });
  process.env.AI_OWNER_UIDS = 'firebase-owner'; owned.mockRejectedValueOnce(new Error('denied'));
  await expect(run()).rejects.toThrow('denied'); expect(embed).not.toHaveBeenCalled();
});
it('reserves quota before one observed provider call and stores source-linked vectors', async () => {
  expect(await run()).toEqual({ stored: 1, complete: true });
  expect(reserve).toHaveBeenCalledWith(expect.objectContaining({ tenantId: tenant, actorUid: 'firebase-owner', appIds: [app] }),
    expect.objectContaining({ pricing: 'embedding' }), expect.objectContaining({ outputTokens: 0 }));
  expect(reserve.mock.invocationCallOrder[0]).toBeLessThan(embed.mock.invocationCallOrder[0]);
  expect(settle).toHaveBeenCalledWith({ id: 'reservation-id' }, { inputTokens: 10, outputTokens: 0 });
  expect(observe.mock.calls[0][4]).toBe('document.embedding');
  const [scope, update] = vectors.updateOne.mock.calls[0];
  expect(scope).toMatchObject({ tenantId: tenant, appId: app, documentId: id, chunkSetId: 'chunk-set', profileId: DOCUMENT_PROFILE_ID });
  expect(update.$set).toMatchObject({ chunkOrdinal: 0, dimensions: 512, vector, pipelineVersion: DOCUMENT_EMBEDDING_PROFILE.pipelineVersion });
  expect(update.$set.text).toBeUndefined();
  expect(docs.updateOne.mock.calls.at(-1)[1].$set).toMatchObject({ embeddingStatus: 'embedded', embeddingProfileId: DOCUMENT_PROFILE_ID });
});
it('redacts provider input and deduplicates repeated chunks within a batch', async () => {
  chunks(['Contact owner@example.com; Bearer secret_token', 'Contact owner@example.com; Bearer secret_token']);
  expect(await run()).toEqual({ stored: 2, complete: true });
  expect(embed).toHaveBeenCalledWith(['Contact [email]; Bearer [redacted]']);
});
it('reuses only tenant/app/profile scoped valid cached vectors without a paid call', async () => {
  vectors.findOne.mockReturnValue(query({ vector }));
  expect(await run()).toEqual({ stored: 1, complete: true });
  expect(vectors.findOne.mock.calls[0][0]).toMatchObject({ tenantId: tenant, appId: app, profileId: DOCUMENT_PROFILE_ID });
  expect(embed).not.toHaveBeenCalled(); expect(reserve).not.toHaveBeenCalled(); expect(vectors.updateOne).toHaveBeenCalledTimes(1);
});
it('ignores malformed cache vectors instead of copying them', async () => {
  vectors.findOne.mockReturnValue(query({ vector: [NaN] }));
  await run(); expect(embed).toHaveBeenCalledTimes(1);
});
it('recognizes completed chunk identities and never re-embeds unchanged content', async () => {
  const input = documentEmbeddingInput(set.chunks[0].text);
  vectors.find.mockReturnValue(query([{ _id: hash('document-vector-v1', tenant, app, id, 'chunk-set', 0, DOCUMENT_PROFILE_ID),
    dimensions: 512, model: DOCUMENT_EMBEDDING_PROFILE.model, pipelineVersion: DOCUMENT_EMBEDDING_PROFILE.pipelineVersion,
    vector, inputHash: input.inputHash, chunkSha256: set.chunks[0].sha256 }]));
  expect(await run()).toEqual({ stored: 0, complete: true });
  expect(embed).not.toHaveBeenCalled(); expect(capacity).not.toHaveBeenCalled();
});
it('does not count malformed saved vectors as completed and repairs them only with valid replacements', async () => {
  const input = documentEmbeddingInput(set.chunks[0].text);
  vectors.find.mockReturnValue(query([{ _id: hash('document-vector-v1', tenant, app, id, 'chunk-set', 0, DOCUMENT_PROFILE_ID),
    dimensions: 512, model: DOCUMENT_EMBEDDING_PROFILE.model, pipelineVersion: DOCUMENT_EMBEDDING_PROFILE.pipelineVersion,
    vector: [NaN], inputHash: input.inputHash, chunkSha256: set.chunks[0].sha256 }]));
  expect(await run()).toEqual({ stored: 1, complete: true });
  expect(embed).toHaveBeenCalledTimes(1);
  expect(vectors.updateOne.mock.calls[0][1].$set.vector).toEqual(vector);
});
it('pauses cache-only recovery if a paid embedding is missing without reserving or calling AI', async () => {
  doc.embeddingCacheOnly = true;
  expect(await run()).toEqual({ stored: 0, complete: false, paidApprovalRequired: true });
  expect(embed).not.toHaveBeenCalled(); expect(reserve).not.toHaveBeenCalled(); expect(settle).not.toHaveBeenCalled();
  const change = docs.updateOne.mock.calls.at(-1)[1];
  expect(change.$set).toMatchObject({ embeddingStatus: 'approval_required', embeddingError: 'AI_COST_APPROVAL_REQUIRED' });
  expect(change.$unset).not.toHaveProperty('embeddingError');
  expect(change.$set).not.toHaveProperty('activeEmbeddingProfileId');
});
it('finishes cache-only recovery from valid saved vectors and publishes only when complete', async () => {
  doc.embeddingCacheOnly = true; vectors.findOne.mockReturnValue(query({ vector }));
  expect(await run()).toEqual({ stored: 1, complete: true });
  expect(embed).not.toHaveBeenCalled(); expect(reserve).not.toHaveBeenCalled();
  expect(docs.updateOne.mock.calls.at(-1)[1].$set.activeEmbeddingProfileId).toBe(DOCUMENT_PROFILE_ID);
});
it('saves available cache hits before pausing for the remaining paid work', async () => {
  doc.embeddingCacheOnly = true; chunks(['First chunk', 'Second chunk']);
  vectors.findOne.mockReturnValueOnce(query({ vector })).mockReturnValueOnce(query(null));
  expect(await run()).toEqual({ stored: 1, complete: false, paidApprovalRequired: true });
  expect(vectors.updateOne).toHaveBeenCalledTimes(1); expect(embed).not.toHaveBeenCalled();
});
it('binds claims, spending checks and publication to the processing generation', async () => {
  doc.processingVersion = 7;
  await run();
  expect(docs.findOneAndUpdate.mock.calls[0][0].processingVersion).toBe(7);
  expect(docs.exists.mock.calls.every((call: any[]) => call[0].processingVersion === 7)).toBe(true);
  expect(docs.updateOne.mock.calls.every((call: any[]) => call[0].processingVersion === 7)).toBe(true);
});
it('processes at most 12 rows and leaves further chunks pending', async () => {
  chunks(Array.from({ length: 13 }, (_, i) => `Unique paragraph ${i}`));
  expect(await run()).toEqual({ stored: 12, complete: false });
  expect(embed.mock.calls[0][0]).toHaveLength(12);
  expect(docs.updateOne.mock.calls.at(-1)[1].$set.embeddingStatus).toBe('pending');
});
it('rejects corrupt chunk hashes or mismatched extraction results before spending', async () => {
  set.chunks[0].sha256 = '0'.repeat(64);
  await expect(run()).rejects.toMatchObject({ code: 'AI_INVALID_INPUT' });
  expect(reserve).not.toHaveBeenCalled(); expect(embed).not.toHaveBeenCalled();
});
it('honors storage capacity and quota denials before the provider call', async () => {
  capacity.mockRejectedValueOnce(new AIError('AI_CAPACITY_LIMIT'));
  await expect(run()).rejects.toMatchObject({ code: 'AI_CAPACITY_LIMIT' });
  reserve.mockRejectedValueOnce(new AIError('AI_QUOTA_EXCEEDED'));
  await expect(run()).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
  expect(embed).not.toHaveBeenCalled();
});
it('cannot start a competing lease or replay a completed/uncertain status', async () => {
  docs.findOneAndUpdate.mockReturnValue(query(null));
  expect(await run()).toEqual({ stored: 0, complete: false }); expect(embed).not.toHaveBeenCalled();
  expect(docs.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ state: 'chunked', chunkSetId: 'chunk-set', $or: expect.any(Array) });
});
it('turns an expired calling lease into uncertainty without repeating the call', async () => {
  doc.embeddingStatus = 'calling'; doc.embeddingLeaseToken = 'old';
  await run(); expect(embed).not.toHaveBeenCalled();
  expect(docs.updateOne.mock.calls[0][0]).toMatchObject({ embeddingLeaseToken: 'old', embeddingLeaseUntil: { $lt: expect.any(Date) } });
  expect(docs.updateOne.mock.calls[0][1].$set.embeddingStatus).toBe('uncertain');
});
it('stops when ownership or cancellation invalidates the lease before spending', async () => {
  users.findOne.mockReturnValue(query(null));
  await expect(run()).rejects.toMatchObject({ code: 'AI_DISABLED' }); expect(embed).not.toHaveBeenCalled();
});
it('refunds its reservation only if the provider definitely did not start', async () => {
  docs.exists.mockResolvedValueOnce({ _id: id }).mockResolvedValueOnce(null);
  await expect(run()).rejects.toMatchObject({ code: 'AI_DISABLED' });
  expect(cancel).toHaveBeenCalledWith({ id: 'reservation-id' }); expect(embed).not.toHaveBeenCalled();
});
it('retains uncertain usage and pauses after a failed provider call', async () => {
  embed.mockRejectedValueOnce(new Error('private error with token'));
  await expect(run()).rejects.toMatchObject({ code: 'AI_PROVIDER_FAILED' });
  expect(settle).toHaveBeenCalledWith({ id: 'reservation-id' }); expect(cancel).not.toHaveBeenCalled();
  expect(docs.updateOne.mock.calls.at(-1)[1].$set.embeddingStatus).toBe('uncertain');
  expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('private');
});
it('rejects invalid provider output and does not persist a vector', async () => {
  embed.mockResolvedValueOnce({ vectors: [Array(512).fill(0)], usage: { inputTokens: 10, outputTokens: 0 } });
  await expect(run()).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' }); expect(vectors.updateOne).not.toHaveBeenCalled();
});
it('does not save vectors after cancellation while the provider was running', async () => {
  embed.mockImplementationOnce(async () => {
    docs.exists.mockResolvedValue(null);
    return { vectors: [vector], usage: { inputTokens: 10, outputTokens: 0 } };
  });
  await expect(run()).rejects.toMatchObject({ code: 'AI_DISABLED' }); expect(vectors.updateOne).not.toHaveBeenCalled();
  expect(settle).toHaveBeenCalledTimes(1);
});
it('does not repeat a billed call when persistence or usage settlement fails', async () => {
  vectors.updateOne.mockRejectedValueOnce(new Error('DB unavailable'));
  await expect(run()).rejects.toMatchObject({ code: 'AI_PERSISTENCE_FAILED' });
  expect(embed).toHaveBeenCalledTimes(1); expect(cancel).not.toHaveBeenCalled();
  expect(docs.updateOne.mock.calls.at(-1)[1].$set.embeddingStatus).toBe('uncertain');
});
it('enforces a deadline before touching storage or billing', async () => {
  await expect(embedDocumentChunks('firebase-owner', id, Date.now() + 20000, embed)).rejects.toMatchObject({ code: 'AI_TIME_BUDGET' });
  expect(owned).not.toHaveBeenCalled(); expect(reserve).not.toHaveBeenCalled();
});
it('selects a scheduled batch using database owners and their current applications', async () => {
  docs.findOneAndUpdate.mockReturnValue(query(null));
  await processDocumentEmbeddings(Date.now() + 55000);
  expect(users.find).toHaveBeenCalledWith({ uid: { $in: ['firebase-owner'] } });
  expect(docs.find.mock.calls[0][0].$and[0]).toEqual({ $or: [{ tenantId: tenant, appId: { $in: [app] } }] });
  expect(owned).toHaveBeenCalledWith('firebase-owner', id, false);
  expect(embed).not.toHaveBeenCalled();
});
it('rotates old active vectors and removes only vectors with inactive parents', async () => {
  vectors.find.mockReturnValue(query([{ _id: 'orphan', tenantId: tenant, documentId: id }, { _id: 'active', tenantId: tenant, documentId: id }]));
  docs.exists.mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: id });
  await pruneDocumentVectors(Date.now() + 10000);
  expect(vectors.deleteOne).toHaveBeenCalledWith({ _id: 'orphan', tenantId: tenant }, { maxTimeMS: 1000 });
  expect(vectors.deleteOne).toHaveBeenCalledTimes(1);
  expect(vectors.updateOne).toHaveBeenCalledWith({ _id: 'active', tenantId: tenant }, { $set: { pruneCheckedAt: expect.any(Date) } }, { maxTimeMS: 1000 });
});
export {};
