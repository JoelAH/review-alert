const mockUser = jest.fn();
const quotas = { updateOne: jest.fn(), findOneAndUpdate: jest.fn() };
const docs = { create: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() };
jest.mock('@libs/models/user', () => ({ UserModel: { findOne: mockUser } }));
jest.mock('@libs/models/knowledge-document', () => ({ DocumentQuotaModel: quotas, KnowledgeDocumentModel: docs }));
const { createDocumentDraft, cancelDocumentDraft, ownedDocument } = require('../drafts');
const tenant = '1'.repeat(24), app = 'a'.repeat(24);
const request = (sizeBytes = 1000) => ({ appId: app, filename: 'faq.md', contentType: 'text/markdown', sizeBytes });
const lean = (value: unknown) => ({ lean: async () => value });
let original: NodeJS.ProcessEnv, quota: any, records: Map<string, any>;
beforeEach(() => {
  original = { ...process.env }; process.env.DOCUMENT_UPLOADS_ENABLED = 'true'; process.env.AI_OWNER_UIDS = 'owner';
  quota = { count: 0, bytes: 0, reservations: {} }; records = new Map();
  mockUser.mockReset().mockReturnValue({ select: () => lean({ _id: tenant, apps: [{ _id: app }] }) });
  quotas.updateOne.mockReset().mockImplementation(async (filter: any, update: any) => {
    if (update.$unset) {
      const path = Object.keys(update.$unset)[0], id = path.split('.')[1];
      if (quota.reservations[id]?.bytes === filter[`${path}.bytes`]) {
        quota.count += update.$inc.count; quota.bytes += update.$inc.bytes; delete quota.reservations[id];
      }
    }
    return {};
  });
  // Conditional mutation at the boundary; real MongoDB concurrency remains a rollout check.
  quotas.findOneAndUpdate.mockReset().mockImplementation(async (filter: any, update: any) => {
    if (!(quota.count < filter.count.$lt && quota.bytes <= filter.bytes.$lte)) return null;
    quota.count += update.$inc.count; quota.bytes += update.$inc.bytes;
    const [path, value] = Object.entries(update.$set)[0]; quota.reservations[path.split('.')[1]] = value;
    return quota;
  });
  docs.create.mockReset().mockImplementation(async (row: any) => { records.set(row._id, { ...row }); return row; });
  docs.findOne.mockReset().mockImplementation((filter: any) => {
    const row = records.get(filter._id); return lean(row && String(row.tenantId) === String(filter.tenantId) ? row : null);
  });
  docs.findOneAndUpdate.mockReset().mockImplementation((filter: any, update: any) => {
    const row = records.get(filter._id);
    if (!row || row.state !== filter.state || String(row.tenantId) !== String(filter.tenantId)) return lean(null);
    Object.assign(row, update.$set); return lean({ ...row });
  });
});
afterEach(() => { process.env = original; });

it('derives ownership from verified actor context and reserves metadata without any upload/provider call', async () => {
  const draft = await createDocumentDraft('owner', request());
  expect(draft).toMatchObject({ appId: app, state: 'pending_upload' });
  const row = records.get(draft.documentId); expect(String(row.tenantId)).toBe(tenant);
  expect(quota).toMatchObject({ count: 1, bytes: 1000 });
  expect(Date.parse(draft.uploadExpiresAt) - row.createdAt.getTime()).toBe(300000);
  expect(draft.url).toBeUndefined(); expect(global.fetch).not.toHaveBeenCalled();
});
it.each([{ tenantId: tenant }, { state: 'ready' }, { sizeBytes: -1 }, { filename: '../secret.pdf' }])('rejects invalid/body-controlled metadata before DB admission: %j', override => {
  return expect(createDocumentDraft('owner', { ...request(), ...override })).rejects.toMatchObject({ statusCode: 400 });
});
it('requires document rollout and ownership independently of search/model flags', async () => {
  process.env.DOCUMENT_UPLOADS_ENABLED = 'false';
  await expect(createDocumentDraft('owner', request())).rejects.toMatchObject({ statusCode: 503 });
  process.env.DOCUMENT_UPLOADS_ENABLED = 'true';
  await expect(createDocumentDraft('foreign', request())).rejects.toMatchObject({ statusCode: 503 });
  await expect(createDocumentDraft('owner', { ...request(), appId: 'b'.repeat(24) })).rejects.toMatchObject({ statusCode: 403 });
  expect(quotas.findOneAndUpdate).not.toHaveBeenCalled();
});
it('bounds interleaved draft admission by count', async () => {
  const results = await Promise.allSettled(Array.from({ length: 25 }, () => createDocumentDraft('owner', request())));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(20); expect(quota.count).toBe(20);
});
it('bounds interleaved draft admission by total bytes', async () => {
  const results = await Promise.allSettled(Array.from({ length: 15 }, () => createDocumentDraft('owner', request(5 * 1024 * 1024))));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(10); expect(quota.bytes).toBe(50 * 1024 * 1024);
});
it('preserves conservative quota on ambiguous document creation rather than over-admitting', async () => {
  docs.create.mockRejectedValue(new Error('private database details'));
  await expect(createDocumentDraft('owner', request())).rejects.toMatchObject({ statusCode: 503, message: 'Document draft could not be confirmed' });
  expect(quota.count).toBe(1);
});
it('cancels a pending draft and releases its reservation exactly once across retries', async () => {
  const draft = await createDocumentDraft('owner', request());
  await cancelDocumentDraft('owner', draft.documentId); await cancelDocumentDraft('owner', draft.documentId);
  expect(quota).toMatchObject({ count: 0, bytes: 0, reservations: {} });
  expect(records.get(draft.documentId).state).toBe('cancelled');
});
it('refuses cancellation after a state race instead of releasing another state\'s storage', async () => {
  const draft = await createDocumentDraft('owner', request());
  docs.findOneAndUpdate.mockReturnValue(lean(null));
  await expect(cancelDocumentDraft('owner', draft.documentId)).rejects.toMatchObject({ statusCode: 409 });
  expect(quota.count).toBe(1);
});
it('denies foreign ownership and removed app access without releasing quota', async () => {
  const draft = await createDocumentDraft('owner', request());
  mockUser.mockReturnValue({ select: () => lean({ _id: '2'.repeat(24), apps: [{ _id: app }] }) });
  await expect(cancelDocumentDraft('owner', draft.documentId)).rejects.toMatchObject({ statusCode: 403 });
  mockUser.mockReturnValue({ select: () => lean({ _id: tenant, apps: [] }) });
  await expect(cancelDocumentDraft('owner', draft.documentId)).rejects.toMatchObject({ statusCode: 403 });
  expect(quota.count).toBe(1);
});
it('allows existing-document authorization for cancellation when uploads/pilot access are disabled', async () => {
  const draft = await createDocumentDraft('owner', request());
  process.env.DOCUMENT_UPLOADS_ENABLED = 'false'; process.env.AI_OWNER_UIDS = '';
  expect((await ownedDocument('owner', draft.documentId, false))._id).toBe(draft.documentId);
  await expect(ownedDocument('owner', draft.documentId)).rejects.toMatchObject({ statusCode: 503 });
});
