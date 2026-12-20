import { createHash } from 'node:crypto';
import { S3Client, GetPublicAccessBlockCommand, GetBucketOwnershipControlsCommand, GetBucketEncryptionCommand,
  GetBucketVersioningCommand, GetBucketLifecycleConfigurationCommand, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { RequestError } from '../security/auth';
import { DOCUMENT_LIMITS } from './policy';

export function documentStorageConfig(env = process.env) {
  const bucket = env.DOCUMENT_BUCKET_NAME || '', region = env.DOCUMENT_BUCKET_REGION || '', owner = env.DOCUMENT_BUCKET_OWNER || '';
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('deployment') ||
      !/^[a-z]{2}(?:-gov)?-[a-z]+-\d$/.test(region) || !/^\d{12}$/.test(owner)) throw new RequestError('Private document storage is not configured', 503);
  return { bucket, region, owner };
}
export type StorageConfig = ReturnType<typeof documentStorageConfig>;
export type UploadSpec = { sizeBytes: number; contentType: string; checksumSha256: string };
export function objectKeys(tenantId: string, appId: string, documentId: string) {
  if (![tenantId, appId].every(v => /^[a-f\d]{24}$/.test(v)) || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(documentId)) {
    throw new RequestError('Invalid document storage scope', 400);
  }
  return { uploadKey: `uploads/${tenantId}/${appId}/${documentId}/source`,
    verifiedKey: `documents/${tenantId}/${appId}/${documentId}/1/source` };
}
export interface DocumentStorage {
  config: StorageConfig;
  verify(): Promise<void>;
  signUpload(key: string, spec: UploadSpec, expiresIn: number): Promise<{ url: string; headers: Record<string, string> }>;
  read(key: string, spec: UploadSpec): Promise<Buffer>;
  seal(key: string, bytes: Buffer, spec: UploadSpec): Promise<void>;
  remove(key: string): Promise<void>;
}
export class S3DocumentStorage implements DocumentStorage {
  private verifiedUntil = 0;
  constructor(public readonly config: StorageConfig, private readonly client = new S3Client({ region: config.region,
    maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED' })) {}
  private params(key?: string) { return { Bucket: this.config.bucket, ExpectedBucketOwner: this.config.owner, Key: key }; }
  async verify() {
    if (this.verifiedUntil > Date.now()) return;
    const [access, ownership, encryption, versioning, lifecycle] = await Promise.all([
      this.client.send(new GetPublicAccessBlockCommand(this.params()), { abortSignal: AbortSignal.timeout(5000) }),
      this.client.send(new GetBucketOwnershipControlsCommand(this.params()), { abortSignal: AbortSignal.timeout(5000) }),
      this.client.send(new GetBucketEncryptionCommand(this.params()), { abortSignal: AbortSignal.timeout(5000) }),
      this.client.send(new GetBucketVersioningCommand(this.params()), { abortSignal: AbortSignal.timeout(5000) }),
      this.client.send(new GetBucketLifecycleConfigurationCommand(this.params()), { abortSignal: AbortSignal.timeout(5000) }),
    ]);
    if (!['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets'].every(k => access.PublicAccessBlockConfiguration?.[k] === true) ||
        !ownership.OwnershipControls?.Rules?.some(r => r.ObjectOwnership === 'BucketOwnerEnforced') ||
        !encryption.ServerSideEncryptionConfiguration?.Rules?.some(r => r.ApplyServerSideEncryptionByDefault?.SSEAlgorithm === 'AES256') || versioning.Status ||
        !lifecycle.Rules?.some(r => r.Status === 'Enabled' && (r.Filter?.Prefix === 'uploads/' || r.Prefix === 'uploads/') && r.Expiration?.Days === 1)) {
      throw new RequestError('Document bucket safeguards are not verified', 503);
    }
    this.verifiedUntil = Date.now() + 60000;
  }
  async signUpload(key: string, spec: UploadSpec, expiresIn: number) {
    if (!key.startsWith('uploads/') || expiresIn < 1 || expiresIn > 300 || !Number.isInteger(spec.sizeBytes) || spec.sizeBytes < 1 || spec.sizeBytes > DOCUMENT_LIMITS.fileBytes) throw new RequestError('Invalid upload grant', 400);
    const command = new PutObjectCommand({ ...this.params(key), ContentLength: spec.sizeBytes, ContentType: spec.contentType,
      ChecksumSHA256: spec.checksumSha256, IfNoneMatch: '*', ServerSideEncryption: 'AES256' });
    const url = await getSignedUrl(this.client, command, { expiresIn,
      signableHeaders: new Set(['content-length', 'content-type', 'if-none-match']),
      unhoistableHeaders: new Set(['x-amz-checksum-sha256', 'x-amz-server-side-encryption', 'x-amz-expected-bucket-owner']) });
    return { url, headers: { 'Content-Type': spec.contentType, 'If-None-Match': '*',
      'x-amz-checksum-sha256': spec.checksumSha256, 'x-amz-server-side-encryption': 'AES256', 'x-amz-expected-bucket-owner': this.config.owner } };
  }
  async read(key: string, spec: UploadSpec) {
    const response = await this.client.send(new GetObjectCommand(this.params(key)), { abortSignal: AbortSignal.timeout(10000) });
    if (response.ContentLength !== spec.sizeBytes || response.ContentType !== spec.contentType || !response.Body) {
      (response.Body as any)?.destroy?.(); throw new RequestError('Uploaded object metadata does not match', 400);
    }
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of response.Body as any) {
      const bytes = Buffer.from(chunk); size += bytes.length;
      if (size > spec.sizeBytes || size > DOCUMENT_LIMITS.fileBytes) { (response.Body as any).destroy?.(); throw new RequestError('Uploaded object exceeds its allowance', 413); }
      chunks.push(bytes);
    }
    const bytes = Buffer.concat(chunks);
    if (size !== spec.sizeBytes || createHash('sha256').update(bytes).digest('base64') !== spec.checksumSha256) throw new RequestError('Uploaded object checksum does not match', 400);
    return bytes;
  }
  async seal(key: string, bytes: Buffer, spec: UploadSpec) {
    if (!key.startsWith('documents/')) throw new RequestError('Invalid verified-document key', 400);
    try {
      await this.client.send(new PutObjectCommand({ ...this.params(key), Body: bytes, ContentLength: bytes.length,
        ContentType: spec.contentType, ChecksumSHA256: spec.checksumSha256, ServerSideEncryption: 'AES256', IfNoneMatch: '*' }),
      { abortSignal: AbortSignal.timeout(10000) });
    } catch (error) {
      if ((error as any)?.$metadata?.httpStatusCode !== 412) throw error;
      await this.read(key, spec); // Retry accepts only an already identical immutable object.
    }
  }
  async remove(key: string) { await this.client.send(new DeleteObjectCommand(this.params(key)), { abortSignal: AbortSignal.timeout(10000) }); }
}
let cached: { signature: string; storage: S3DocumentStorage } | undefined;
export function documentStorage() {
  const config = documentStorageConfig(), signature = JSON.stringify(config);
  if (!cached || cached.signature !== signature) cached = { signature, storage: new S3DocumentStorage(config) };
  return cached.storage;
}
