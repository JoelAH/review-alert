const docs = { findOneAndUpdate: jest.fn(), updateOne: jest.fn() };
const windows = { updateOne: jest.fn(), findOneAndUpdate: jest.fn() };
const mockOwner = jest.fn(), mockOwned = jest.fn(), mockDraft = jest.fn();
jest.mock('@libs/models/knowledge-document', () => ({ KnowledgeDocumentModel: docs, DocumentWindowModel: windows }));
jest.mock('../drafts', () => ({ ownerFor: mockOwner, ownedDocument: mockOwned, createDocumentDraft: mockDraft,
  ownsApp: (owner: any, appId: string) => owner.apps.some((a: any) => a._id === appId) }));
const { createHash } = require('node:crypto');
const { startDocumentUpload, completeDocumentUpload, cancelDocumentUpload } = require('../uploads');
const { objectKeys } = require('../storage');
const tenant = '1'.repeat(24), app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const bytes = Buffer.from('# FAQ\nLogin help.'), sha256 = createHash('sha256').update(bytes).digest('hex');
const request = { appId: app, filename: 'faq.md', contentType: 'text/markdown', sizeBytes: bytes.length, sha256 };
const lean = (value: unknown) => ({ lean: async () => value });
let doc: any, store: any;
beforeEach(() => {
  doc = { _id: id, tenantId: tenant, appId: app, ...objectKeys(tenant, app, id), storageBucket: 'test-private-bucket',
    filename: request.filename, contentType: request.contentType, sizeBytes: bytes.length, checksumSha256: Buffer.from(sha256, 'hex').toString('base64'),
    state: 'pending_upload', uploadExpiresAt: new Date(Date.now() + 300000) };
  mockOwner.mockReset().mockResolvedValue({ _id: tenant, apps: [{ _id: app }] });
  mockOwned.mockReset().mockImplementation(async () => ({ ...doc }));
  mockDraft.mockReset().mockResolvedValue({ documentId: id, appId: app, state: 'pending_upload', uploadExpiresAt: doc.uploadExpiresAt.toISOString() });
  windows.updateOne.mockReset().mockResolvedValue({}); windows.findOneAndUpdate.mockReset().mockResolvedValue({ count: 1 });
  docs.findOneAndUpdate.mockReset().mockImplementation((_filter: any, update: any) => {
    Object.assign(doc, update.$set); for (const k of Object.keys(update.$unset || {})) delete doc[k]; return lean({ ...doc });
  });
  docs.updateOne.mockReset().mockResolvedValue({});
  store = { config: { bucket: 'test-private-bucket' }, verify: jest.fn().mockResolvedValue(undefined),
    signUpload: jest.fn().mockResolvedValue({ url: 'https://private.example/upload-signature', headers: {} }),
    read: jest.fn().mockResolvedValue(bytes), seal: jest.fn().mockResolvedValue(undefined), remove: jest.fn() };
});
it('binds a server-owned checksum/key before issuing a short-lived upload grant', async () => {
  expect(await startDocumentUpload('owner', request, store)).toMatchObject({ documentId: id, upload: { method: 'PUT', sizeBytes: bytes.length } });
  expect(mockDraft).toHaveBeenCalledWith('owner', expect.not.objectContaining({ sha256 }));
  expect(store.signUpload).toHaveBeenCalledWith(doc.uploadKey, expect.objectContaining({ checksumSha256: doc.checksumSha256 }), expect.any(Number));
});
it('rejects caller-controlled storage keys and foreign apps before any grant', async () => {
  await expect(startDocumentUpload('owner', { ...request, uploadKey: 'foreign' }, store)).rejects.toMatchObject({ statusCode: 400 });
  await expect(startDocumentUpload('owner', { ...request, appId: 'b'.repeat(24) }, store)).rejects.toMatchObject({ statusCode: 403 });
  expect(store.signUpload).not.toHaveBeenCalled(); expect(mockDraft).not.toHaveBeenCalled();
});
it('refuses admission on unsafe storage or rate exhaustion before reserving a draft', async () => {
  windows.findOneAndUpdate.mockResolvedValueOnce(null);
  await expect(startDocumentUpload('owner', request, store)).rejects.toMatchObject({ statusCode: 429 });
  store.verify.mockRejectedValueOnce(new Error('unsafe bucket'));
  await expect(startDocumentUpload('owner', request, store)).rejects.toThrow(); expect(mockDraft).not.toHaveBeenCalled();
});
it('does not expose a signed grant if cancellation occurs while signing', async () => {
  store.signUpload.mockImplementation(async () => { doc.state = 'cancel_requested'; return { url: 'secret-grant', headers: {} }; });
  await expect(startDocumentUpload('owner', request, store)).rejects.toMatchObject({ statusCode: 409 });
});
it('verifies bytes and seals a separate object, without marking the document retrieval-ready', async () => {
  const result = await completeDocumentUpload('owner', id, store);
  expect(result).toMatchObject({ documentId: id, state: 'uploaded_unverified', sha256 });
  expect(store.seal).toHaveBeenCalledWith(doc.verifiedKey, bytes, expect.any(Object)); expect(mockOwned).toHaveBeenCalledTimes(2);
});
it('returns a completed upload idempotently without re-reading/re-writing S3', async () => {
  doc.state = 'uploaded_unverified'; doc.sha256 = sha256;
  await completeDocumentUpload('owner', id, store); expect(store.read).not.toHaveBeenCalled(); expect(store.seal).not.toHaveBeenCalled();
});
it.each(['foreign-key', 'expired', 'busy', 'mismatched-bytes'])('rejects invalid completion: %s', async reason => {
  if (reason === 'foreign-key') doc.uploadKey = 'uploads/foreign/source';
  if (reason === 'expired') doc.uploadExpiresAt = new Date(0);
  if (reason === 'busy') { doc.state = 'validating'; doc.leaseUntil = new Date(Date.now() + 60000); }
  if (reason === 'mismatched-bytes') store.read.mockResolvedValue(Buffer.alloc(bytes.length, 65));
  await expect(completeDocumentUpload('owner', id, store)).rejects.toThrow(); expect(store.seal).not.toHaveBeenCalled();
});
it('cannot publish a cancelled completion even after an in-flight S3 seal finishes', async () => {
  store.seal.mockImplementation(async () => { doc.state = 'cancel_requested'; });
  docs.findOneAndUpdate.mockImplementation((filter: any, update: any) => {
    if (filter.state === 'validating' && doc.state !== 'validating') return lean(null);
    Object.assign(doc, update.$set); return lean({ ...doc });
  });
  await expect(completeDocumentUpload('owner', id, store)).rejects.toMatchObject({ statusCode: 409 });
  expect(doc.state).toBe('cancel_requested');
});
it('cancellation revokes access state without releasing quota while an upload URL is valid', async () => {
  doc.state = 'validating';
  expect(await cancelDocumentUpload('owner', id)).toMatchObject({ state: 'cancel_requested' });
  expect(store.remove).not.toHaveBeenCalled(); expect(doc.state).toBe('cancel_requested');
});
export {};
