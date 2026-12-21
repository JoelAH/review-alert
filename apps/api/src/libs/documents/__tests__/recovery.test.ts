const owned = jest.fn(), admit = jest.fn(), update = jest.fn();
jest.mock('../drafts', () => ({ ownedDocument: owned }));
jest.mock('../uploads', () => ({ admitDocumentRequest: admit }));
jest.mock('@libs/models/knowledge-document', () => ({ KnowledgeDocumentModel: { findOneAndUpdate: update } }));
const { requestDocumentProcessing } = require('../recovery');
const { EXTRACTION_PROFILE } = require('../extraction-contract');
const tenant = '1'.repeat(24), app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const request = () => ({ requestId, expectedVersion: 0, operation: 'resume-embeddings' });
let original: NodeJS.ProcessEnv, doc: any;
beforeEach(() => {
  original = { ...process.env }; process.env.DOCUMENT_RECOVERY_ENABLED = 'true';
  doc = { _id: id, tenantId: tenant, appId: app, state: 'chunked', chunkSetId: 'source-set', revision: 1,
    sha256: '0'.repeat(64), extractionProfile: EXTRACTION_PROFILE, embeddingStatus: 'uncertain', embeddingReservationId: 'old-reservation' };
  owned.mockReset().mockImplementation(async () => doc); admit.mockReset().mockResolvedValue(undefined);
  update.mockReset().mockImplementation((_filter: any, change: any) => ({ lean: async () => {
    Object.assign(doc, change.$set); doc.controlHistory = [...(doc.controlHistory || []), change.$push.controlHistory];
    return doc;
  } }));
});
afterEach(() => { process.env = original; });
const run = (input: unknown = request(), uid = 'firebase-owner') => requestDocumentProcessing(uid, id, input);
it('queues cache-only recovery and records approval/audit data atomically without an AI call', async () => {
  expect(await run()).toEqual({ documentId: id, requestId, processingVersion: 1, state: 'chunked', embeddingStatus: 'pending', embeddingCacheOnly: true });
  const [filter, change, options] = update.mock.calls[0];
  expect(filter).toMatchObject({ _id: id, tenantId: tenant, appId: app, state: 'chunked', processingVersion: { $exists: false } });
  expect(change.$set).toMatchObject({ embeddingCacheOnly: true, processingVersion: 1, embeddingStatus: 'pending' });
  expect(change.$push.controlHistory).toMatchObject({ requestId, version: 1, expectedVersion: 0, allowPaidEmbeddingCalls: false,
    previousEmbeddingStatus: 'uncertain', previousReservationId: 'old-reservation', actorHash: expect.stringMatching(/^[a-f\d]{64}$/) });
  expect(JSON.stringify(change)).not.toContain('firebase-owner');
  expect(options.runValidators).toBe(true); expect(global.fetch).not.toHaveBeenCalled();
});
it('allows paid missing-chunk work only when explicitly requested, with a matching audit record', async () => {
  await run({ ...request(), allowPaidEmbeddingCalls: true });
  expect(update.mock.calls[0][1].$set.embeddingCacheOnly).toBe(false);
  expect(update.mock.calls[0][1].$push.controlHistory.allowPaidEmbeddingCalls).toBe(true);
});
it('replays an identical request without requeueing, changing approval or consuming rate admission', async () => {
  const first = await run();
  expect(await run()).toEqual(first); expect(update).toHaveBeenCalledTimes(1); expect(admit).toHaveBeenCalledTimes(1);
  await expect(run({ ...request(), allowPaidEmbeddingCalls: true })).rejects.toMatchObject({ statusCode: 409 });
});
it('rejects stale expected versions and competing atomic state changes', async () => {
  doc.processingVersion = 2;
  await expect(run()).rejects.toMatchObject({ statusCode: 409 }); expect(update).not.toHaveBeenCalled();
  doc.processingVersion = undefined; update.mockReturnValueOnce({ lean: async () => null });
  await expect(run()).rejects.toMatchObject({ statusCode: 409 });
});
it.each([{ tenantId: tenant }, { model: 'arbitrary' }, { profileId: 'foreign' }, { operation: 'delete' },
  { expectedVersion: -1 }, { expectedVersion: 100 }, { allowPaidEmbeddingCalls: 'true' }, { requestId: 'invalid' }])
  ('rejects injected or malformed controls: %j', async override => {
    await expect(run({ ...request(), ...override })).rejects.toMatchObject({ statusCode: 400 });
    expect(owned).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled();
  });
it('enforces the independent flag and owner allowlist before touching document state', async () => {
  process.env.DOCUMENT_RECOVERY_ENABLED = 'false'; await expect(run()).rejects.toMatchObject({ statusCode: 503 });
  process.env.DOCUMENT_RECOVERY_ENABLED = 'true'; await expect(run(request(), 'foreign-owner')).rejects.toMatchObject({ statusCode: 503 });
  expect(owned).not.toHaveBeenCalled();
});
it('rechecks app ownership and kill switch after rate admission', async () => {
  owned.mockRejectedValueOnce(new Error('access denied')); await expect(run()).rejects.toThrow('access denied');
  admit.mockImplementationOnce(async () => { process.env.DOCUMENT_RECOVERY_ENABLED = 'false'; });
  await expect(run()).rejects.toMatchObject({ statusCode: 503 }); expect(update).not.toHaveBeenCalled();
});
it.each(['cancel_requested', 'cancelled'])('never resurrects a %s document', async state => {
  doc.state = state; await expect(run()).rejects.toMatchObject({ statusCode: 409 }); expect(update).not.toHaveBeenCalled();
});
it('refuses active processing but allows an expired calling lease to recover in cache-only mode', async () => {
  doc.embeddingStatus = 'calling'; doc.embeddingLeaseToken = 'old'; doc.embeddingLeaseUntil = new Date(Date.now() + 60000);
  await expect(run()).rejects.toMatchObject({ statusCode: 409 });
  doc.embeddingLeaseUntil = new Date(0); await run();
  expect(update.mock.calls[0][0].embeddingLeaseToken).toBe('old');
  expect(update.mock.calls[0][1].$unset.embeddingLeaseToken).toBe('');
  expect(update.mock.calls[0][1].$set.embeddingCacheOnly).toBe(true);
});
it('retries failed extraction with reset attempts and no default permission to pay for embeddings', async () => {
  doc.state = 'extraction_failed'; doc.verifiedKey = 'server-bound-source'; doc.extractionError = 'DOCUMENT_TIMEOUT'; doc.extractionAttempts = 3;
  await run({ ...request(), operation: 'retry-extraction' });
  expect(update.mock.calls[0][1].$set).toMatchObject({ state: 'uploaded_unverified', extractionAttempts: 0, embeddingCacheOnly: true });
});
it('does not retry an invalid/unsupported file or re-extract an already completed source', async () => {
  doc.state = 'extraction_failed'; doc.verifiedKey = 'source'; doc.extractionError = 'DOCUMENT_ENCRYPTED';
  await expect(run({ ...request(), operation: 'retry-extraction' })).rejects.toMatchObject({ statusCode: 409 });
  doc.state = 'chunked'; await expect(run({ ...request(), operation: 'retry-extraction' })).rejects.toMatchObject({ statusCode: 409 });
  expect(update).not.toHaveBeenCalled();
});
it('reindexes the same source while preserving its last published embedding profile', async () => {
  doc.embeddingStatus = 'embedded'; doc.embeddingProfileId = 'published-profile';
  await run({ ...request(), operation: 'reindex' });
  expect(update.mock.calls[0][1].$set).toMatchObject({ state: 'chunked', activeEmbeddingProfileId: 'published-profile', embeddingStatus: 'pending' });
});
it('does not publish a never-completed source while resuming partial embedding work', async () => {
  await run(); expect(update.mock.calls[0][1].$set.activeEmbeddingProfileId).toBeUndefined();
});
it('limits cooldown and audit growth without discarding earlier approval decisions', async () => {
  doc.lastProcessingRequestAt = new Date(); await expect(run()).rejects.toMatchObject({ statusCode: 429 });
  doc.lastProcessingRequestAt = undefined; doc.controlHistory = Array.from({ length: 100 }, (_, i) => ({ requestId: `old-${i}` }));
  await expect(run()).rejects.toMatchObject({ statusCode: 429 }); expect(update).not.toHaveBeenCalled();
});
export {};
