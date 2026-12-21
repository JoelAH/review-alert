import { createHash, randomUUID } from 'node:crypto';
import { openSync, writeFileSync, closeSync } from 'node:fs';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { documentStorageConfig, objectKeys, S3DocumentStorage } from '../libs/documents/storage';
import { inspectDocumentUpload } from '../libs/documents/policy';

export function smokeConfig(env = process.env) {
  if (env.DOCUMENT_STORAGE_SMOKE_ENABLED !== 'true') throw new Error('SMOKE_DISABLED');
  const config = documentStorageConfig(env);
  if (config.bucket !== `appreviewquest-docs-${config.owner}-${config.region}-dev`) throw new Error('DEDICATED_DEV_BUCKET_REQUIRED');
  return config;
}

// Real S3 adapter/protocol test only: no MongoDB, Firebase session, deployed
// Lambda invocation, PDF extraction, embeddings, or model API calls.
export async function main(args = process.argv.slice(2)) {
  if (args.length !== 2 || args[0] !== '--out' || !args[1]) throw new Error('OUTPUT_REQUIRED');
  const config = smokeConfig();
  const fd = openSync(args[1], 'wx', 0o600);
  const client = new S3Client({ region: config.region, maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const storage = new S3DocumentStorage(config, client);
  const keys = objectKeys('111111111111111111111111', 'aaaaaaaaaaaaaaaaaaaaaaa1', randomUUID());
  const invalidKey = objectKeys('111111111111111111111111', 'aaaaaaaaaaaaaaaaaaaaaaa1', randomUUID()).uploadKey;
  const cleanupKeys = [keys.uploadKey, keys.verifiedKey, invalidKey];
  const bytes = Buffer.from('# Storage smoke test\nSynthetic AppReviewQuest document.\n');
  const spec = { sizeBytes: bytes.length, contentType: 'text/markdown', checksumSha256: createHash('sha256').update(bytes).digest('base64') };
  const checks: { name: string; passed: boolean }[] = [];
  let errorCode: string | undefined;
  const check = (name: string, passed: boolean) => {
    checks.push({ name, passed });
    if (!passed) throw new Error(`CHECK_FAILED_${name.toUpperCase()}`);
  };
  try {
    await storage.verify(); check('bucket_safeguards', true);
    const grant = await storage.signUpload(keys.uploadKey, spec, 60);
    const preflight = await fetch(grant.url, { method: 'OPTIONS', headers: { Origin: 'https://www.appreviewquest.com',
      'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': Object.keys(grant.headers).map(k => k.toLowerCase()).join(',') },
      redirect: 'error', signal: AbortSignal.timeout(10000) });
    check('cors_preflight', preflight.ok && preflight.headers.get('access-control-allow-origin') === 'https://www.appreviewquest.com');
    await preflight.body?.cancel();
    const upload = await fetch(grant.url, { method: 'PUT', headers: { ...grant.headers, 'Content-Length': String(bytes.length) },
      body: bytes, redirect: 'error', signal: AbortSignal.timeout(10000) });
    check('signed_upload', upload.ok); await upload.body?.cancel();
    check('bounded_read_and_checksum', (await storage.read(keys.uploadKey, spec)).equals(bytes));
    const envelope = inspectDocumentUpload({ appId: 'aaaaaaaaaaaaaaaaaaaaaaa1', filename: 'smoke.md', contentType: spec.contentType, sizeBytes: bytes.length }, bytes);
    check('text_envelope', envelope.status === 'envelope-checked');
    const replay = await fetch(grant.url, { method: 'PUT', headers: { ...grant.headers, 'Content-Length': String(bytes.length) },
      body: bytes, redirect: 'error', signal: AbortSignal.timeout(10000) });
    check('overwrite_rejected', replay.status === 412); await replay.body?.cancel();
    const badGrant = await storage.signUpload(invalidKey, spec, 60);
    const invalid = await fetch(badGrant.url, { method: 'PUT', headers: { ...badGrant.headers, 'Content-Length': String(bytes.length) },
      body: Buffer.alloc(bytes.length, 65), redirect: 'error', signal: AbortSignal.timeout(10000) });
    check('wrong_checksum_rejected', invalid.status === 400); await invalid.body?.cancel();
    await storage.seal(keys.verifiedKey, bytes, spec);
    check('protected_copy', (await storage.read(keys.verifiedKey, spec)).equals(bytes));
    await storage.seal(keys.verifiedKey, bytes, spec); check('protected_copy_retry', true);
    const publicUrl = `https://${config.bucket}.s3.${config.region}.amazonaws.com/${keys.verifiedKey}`;
    const anonymous = await fetch(publicUrl, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    check('anonymous_access_denied', anonymous.status === 403); await anonymous.body?.cancel();
  } catch (error) {
    errorCode = error instanceof Error && /^CHECK_FAILED_[A-Z_]+$/.test(error.message) ? error.message : 'STORAGE_SMOKE_FAILED';
  } finally {
    for (const key of cleanupKeys) {
      try {
        await storage.remove(key);
        try {
          await client.send(new HeadObjectCommand({ Bucket: config.bucket, ExpectedBucketOwner: config.owner, Key: key }), { abortSignal: AbortSignal.timeout(5000) });
          checks.push({ name: 'test_object_removed', passed: false });
        } catch (error) { checks.push({ name: 'test_object_removed', passed: (error as any)?.$metadata?.httpStatusCode === 404 }); }
      } catch { checks.push({ name: 'test_object_removed', passed: false }); }
    }
    client.destroy();
  }
  const report = { feature: '07B private document storage', stage: 'dev', region: config.region, createdAt: new Date().toISOString(),
      syntheticFileBytes: bytes.length, checks, passed: !errorCode && checks.every(c => c.passed),
      ...(errorCode ? { errorCode } : {}), modelApiCalls: 0, productionDeployment: false,
      scope: 'Real S3 adapter/protocol test with the operator AWS identity. No deployed Lambda role, application auth, MongoDB quota, or browser UI test.',
      resourceIdentifiers: 'Bucket/account/policy outputs kept in ignored local configuration, not this report.' };
  try { writeFileSync(fd, JSON.stringify(report, null, 2) + '\n'); } finally { closeSync(fd); }
  console.log(JSON.stringify({ passed: report.passed, checks: checks.length, syntheticFileBytes: bytes.length, modelApiCalls: 0 }));
  if (!report.passed) throw new Error('STORAGE_SMOKE_FAILED');
  return report;
}
if (require.main === module) {
  require('dotenv').config();
  main().catch(() => { console.error('Document storage smoke failed; raw AWS responses, URLs, and credentials are omitted. Inspect the safe report/configuration.'); process.exitCode = 1; });
}
