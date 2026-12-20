import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { S3Client } from '@aws-sdk/client-s3';
import { S3DocumentStorage, documentStorageConfig, objectKeys } from '../storage';
const config = { bucket: 'appreviewquest-documents-test', region: 'us-east-1', owner: '123456789012' };
const key = objectKeys('1'.repeat(24), 'a'.repeat(24), '11111111-1111-4111-8111-111111111111');
const bytes = Buffer.from('# Release notes\nLogin fixed.');
const spec = { contentType: 'text/markdown', sizeBytes: bytes.length, checksumSha256: createHash('sha256').update(bytes).digest('base64') };
function safeguards(name: string) {
  const data: Record<string, any> = {
    GetPublicAccessBlockCommand: { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } },
    GetBucketOwnershipControlsCommand: { OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] } },
    GetBucketEncryptionCommand: { ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] } },
    GetBucketVersioningCommand: {}, GetBucketLifecycleConfigurationCommand: { Rules: [{ Status: 'Enabled', Filter: { Prefix: 'uploads/' }, Expiration: { Days: 1 } }] },
  };
  return data[name];
}
it('requires explicit private bucket/region/account configuration and server-generated keys', () => {
  expect(() => documentStorageConfig({})).toThrow();
  expect(documentStorageConfig({ DOCUMENT_BUCKET_NAME: config.bucket, DOCUMENT_BUCKET_REGION: config.region, DOCUMENT_BUCKET_OWNER: config.owner })).toEqual(config);
  expect(() => objectKeys('../tenant', 'a'.repeat(24), 'bad')).toThrow();
});
it('verifies bucket privacy, encryption, ownership, non-versioning, and lifecycle with a short cache', async () => {
  const send = jest.fn(async command => safeguards(command.constructor.name));
  const storage = new S3DocumentStorage(config, { send } as any);
  await storage.verify(); await storage.verify(); expect(send).toHaveBeenCalledTimes(5);
});
it.each(['GetPublicAccessBlockCommand', 'GetBucketOwnershipControlsCommand', 'GetBucketEncryptionCommand', 'GetBucketVersioningCommand', 'GetBucketLifecycleConfigurationCommand'])('fails closed if %s is unsafe or missing', async unsafe => {
  const send = jest.fn(async command => command.constructor.name === unsafe ? (unsafe === 'GetBucketVersioningCommand' ? { Status: 'Enabled' } : {}) : safeguards(command.constructor.name));
  await expect(new S3DocumentStorage(config, { send } as any).verify()).rejects.toMatchObject({ statusCode: 503 });
});
it('uses the real SDK signer with length/type/checksum/create-only headers fixed and a 5-minute expiry', async () => {
  const client = new S3Client({ region: config.region, credentials: { accessKeyId: 'unit-test-key', secretAccessKey: 'unit-test-secret' }, requestChecksumCalculation: 'WHEN_REQUIRED' });
  try {
    const grant = await new S3DocumentStorage(config, client).signUpload(key.uploadKey, spec, 300);
    const url = new URL(grant.url), signed = url.searchParams.get('X-Amz-SignedHeaders') || '';
    for (const header of ['content-length', 'content-type', 'if-none-match', 'x-amz-checksum-sha256']) expect(signed).toContain(header);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(grant.headers).toMatchObject({ 'If-None-Match': '*', 'Content-Type': spec.contentType, 'x-amz-checksum-sha256': spec.checksumSha256 });
    expect(global.fetch).not.toHaveBeenCalled();
  } finally { client.destroy(); }
});
it.each(['length', 'type', 'hash', 'oversize'])('rejects an invalid object %s while bounded-reading', async reason => {
  const response = { ContentLength: reason === 'length' ? 1 : bytes.length, ContentType: reason === 'type' ? 'application/pdf' : spec.contentType,
    Body: Readable.from([reason === 'hash' ? Buffer.alloc(bytes.length, 65) : reason === 'oversize' ? Buffer.concat([bytes, bytes]) : bytes]) };
  const storage = new S3DocumentStorage(config, { send: jest.fn().mockResolvedValue(response) } as any);
  await expect(storage.read(key.uploadKey, spec)).rejects.toMatchObject({ statusCode: reason === 'oversize' ? 413 : 400 });
});
it('reads matching bytes and binds expected bucket owner on every object operation', async () => {
  const send = jest.fn().mockResolvedValue({ ContentLength: bytes.length, ContentType: spec.contentType, Body: Readable.from([bytes]) });
  const storage = new S3DocumentStorage(config, { send } as any);
  expect(await storage.read(key.uploadKey, spec)).toEqual(bytes);
  await storage.remove(key.uploadKey);
  expect(send.mock.calls[0][0].input).toMatchObject({ ExpectedBucketOwner: config.owner, Bucket: config.bucket, Key: key.uploadKey });
});
it('seals create-only and accepts a retry only after checking the existing final bytes', async () => {
  const send = jest.fn().mockRejectedValueOnce({ $metadata: { httpStatusCode: 412 } })
    .mockResolvedValueOnce({ ContentLength: bytes.length, ContentType: spec.contentType, Body: Readable.from([bytes]) });
  await new S3DocumentStorage(config, { send } as any).seal(key.verifiedKey, bytes, spec);
  expect(send.mock.calls[0][0].input).toMatchObject({ Key: key.verifiedKey, IfNoneMatch: '*', ChecksumSHA256: spec.checksumSha256 });
  expect(send).toHaveBeenCalledTimes(2);
});
