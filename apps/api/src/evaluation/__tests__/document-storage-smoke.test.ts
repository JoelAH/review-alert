import { smokeConfig, main } from '../document-storage-smoke';
const owner = '123456789012', region = 'us-east-1';
const env = { DOCUMENT_STORAGE_SMOKE_ENABLED: 'true', DOCUMENT_BUCKET_NAME: `appreviewquest-docs-${owner}-${region}-dev`, DOCUMENT_BUCKET_REGION: region, DOCUMENT_BUCKET_OWNER: owner };
it('requires explicit enablement and the exact dedicated dev bucket', () => {
  expect(smokeConfig(env).bucket).toBe(env.DOCUMENT_BUCKET_NAME);
  expect(() => smokeConfig({ ...env, DOCUMENT_STORAGE_SMOKE_ENABLED: 'false' })).toThrow('SMOKE_DISABLED');
  expect(() => smokeConfig({ ...env, DOCUMENT_BUCKET_NAME: `appreviewquest-docs-${owner}-${region}-prod` })).toThrow('DEDICATED_DEV_BUCKET_REQUIRED');
  expect(() => smokeConfig({ ...env, DOCUMENT_BUCKET_OWNER: '111111111111' })).toThrow('DEDICATED_DEV_BUCKET_REQUIRED');
});
it('rejects missing output arguments before any external call', async () => {
  await expect(main([])).rejects.toThrow('OUTPUT_REQUIRED'); expect(global.fetch).not.toHaveBeenCalled();
});
