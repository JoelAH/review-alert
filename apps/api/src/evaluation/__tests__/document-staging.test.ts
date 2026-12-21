import mongoose from 'mongoose';
import { documentDemoPlan, stagingSettings, main, DOCUMENT_DEMO, inspectDocumentStaging } from '../document-staging';
import { extractDocument } from '../../libs/documents/extraction';
import { S3Client } from '@aws-sdk/client-s3';
import { DOCUMENT_VECTOR_INDEX, documentVectorIndexDefinition } from '../../libs/search/document-vector-index';
const valid = { DOCUMENT_STAGING_CHECK_ENABLED: 'true', DOCUMENT_STAGING_DB_URI: 'mongodb://127.0.0.1:1/appalert_test',
  DOCUMENT_BUCKET_NAME: 'appreviewquest-docs-123456789012-us-east-1-dev', DOCUMENT_BUCKET_REGION: 'us-east-1', DOCUMENT_BUCKET_OWNER: '123456789012' };
beforeEach(() => {
  jest.spyOn(mongoose, 'createConnection'); jest.spyOn(console, 'log').mockImplementation(() => {});
});
it('produces a repeatable offline plan with two calls and a 256-token ceiling, without connecting', async () => {
  const plan = documentDemoPlan();
  expect(plan.proposedLiveBudget).toMatchObject({ maxModelCalls: 2, maxInputTokens: 256, paidRetries: 0, judgeCalls: 0 });
  expect(plan.proposedLiveBudget.conservativeInputBound).toBeLessThanOrEqual(256);
  expect(plan.modelApiCalls).toBe(0); expect(plan.externalWrites).toBe(0); expect(plan.liveExecutionImplemented).toBe(false);
  expect(await main(['--plan'])).toEqual(plan);
  expect(mongoose.createConnection).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
});
it('uses the actual local parser/splitter to prove the proposed fixture produces one citeable chunk', async () => {
  const result = await extractDocument(Buffer.from(DOCUMENT_DEMO.text), 'markdown');
  expect(result.chunks).toHaveLength(1); expect(result.chunks[0].heading).toBe('Login issue');
  expect(result.chunks[0].text).toContain('login fails offline'); expect(global.fetch).not.toHaveBeenCalled();
});
it('requires explicit read-only settings, a named test database and the dedicated dev bucket', () => {
  expect(() => stagingSettings({ DB_URI: valid.DOCUMENT_STAGING_DB_URI })).toThrow('EXPLICIT_STAGING_CONNECTION_REQUIRED');
  expect(stagingSettings(valid).origin).toBe('http://localhost:8000');
  for (const uri of ['mongodb://localhost/appalert', 'mongodb://localhost/', 'mongodb://localhost/appalert_test?dbName=appalert']) {
    expect(() => stagingSettings({ ...valid, DOCUMENT_STAGING_DB_URI: uri })).toThrow('ISOLATED_DATABASE_REQUIRED');
  }
  expect(() => stagingSettings({ ...valid, DOCUMENT_BUCKET_NAME: 'appreviewquest-docs-123456789012-us-east-1-prod' })).toThrow('DEDICATED_DEV_BUCKET_REQUIRED');
  expect(mongoose.createConnection).not.toHaveBeenCalled();
});
it('rejects unsafe origins/budgets and has no live execution or infrastructure mutation mode', async () => {
  for (const origin of ['http://external.example', 'https://user:password@example.com', 'https://example.com/path']) {
    expect(() => stagingSettings({ ...valid, DOCUMENT_STAGING_ORIGIN: origin })).toThrow('INVALID_STAGING_ORIGIN');
  }
  expect(() => stagingSettings({ ...valid, AI_EMBEDDING_MAX_DB_BYTES: '-1' })).toThrow('INVALID_DB_BUDGET');
  await expect(main(['--run'])).rejects.toThrow('EXPLICIT_MODE_REQUIRED');
  await expect(main(['--deploy'])).rejects.toThrow('EXPLICIT_MODE_REQUIRED');
  expect(mongoose.createConnection).not.toHaveBeenCalled();
});
it('inspects only metadata/read commands and never equates preflight success with live demo readiness', async () => {
  const db = { databaseName: 'appalert_test', command: jest.fn().mockImplementation(async command => {
    if (command.ping) return { ok: 1 };
    if (command.dbStats) return { dataSize: 1000, indexSize: 1000 };
    throw new Error('Unexpected database command');
  }), collection: jest.fn().mockReturnValue({ listSearchIndexes: () => ({ toArray: async () => [{ name: DOCUMENT_VECTOR_INDEX,
    type: 'vectorSearch', status: 'READY', queryable: true, latestDefinition: documentVectorIndexDefinition() }] }) }) };
  const close = jest.fn().mockResolvedValue(undefined);
  (mongoose.createConnection as jest.Mock).mockReturnValue({ asPromise: async () => undefined, db, close });
  const send = jest.spyOn(S3Client.prototype, 'send').mockImplementation((async (command: any) => {
    const type = command.constructor.name;
    if (type === 'GetPublicAccessBlockCommand') return { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } };
    if (type === 'GetBucketOwnershipControlsCommand') return { OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] } };
    if (type === 'GetBucketEncryptionCommand') return { ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] } };
    if (type === 'GetBucketVersioningCommand') return {};
    if (type === 'GetBucketLifecycleConfigurationCommand') return { Rules: [{ Status: 'Enabled', Prefix: 'uploads/', Expiration: { Days: 1 } }] };
    if (type === 'GetBucketCorsCommand') return { CORSRules: [{ AllowedOrigins: ['http://localhost:8000'], AllowedMethods: ['PUT'],
      AllowedHeaders: ['content-type', 'if-none-match', 'x-amz-checksum-sha256', 'x-amz-server-side-encryption', 'x-amz-expected-bucket-owner'] }] };
    throw new Error('Unexpected AWS command');
  }) as any);
  const report = await inspectDocumentStaging(stagingSettings({ ...valid, AI_EMBEDDING_MAX_DB_BYTES: '1000000' }));
  expect(report).toMatchObject({ preflightPassed: true, liveDemoReady: false, modelApiCalls: 0, externalWrites: 0, corsInspected: true });
  expect(close).toHaveBeenCalledTimes(1);
  expect(db.collection).toHaveBeenCalledWith('knowledge_vectors');
  expect(send.mock.calls.every(([command]) => command.constructor.name.startsWith('Get'))).toBe(true);
  expect(global.fetch).not.toHaveBeenCalled();
});
