const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const root = path.resolve(__dirname, '..'), cwd = path.join(root, 'apps/api');
const config = path.join(cwd, '.security-package-check.js');
async function run(args, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit' });
  await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Package check exited ${code}`))); });
}
(async () => {
  const env = { ...process.env, DB_URI: 'mongodb://127.0.0.1:1/security_package', OPENAI_API_KEY: '', EMAIL_URL: 'https://example.invalid', EMAIL_API_KEY: '',
    AI_OWNER_UIDS: '', LANGSMITH_API_KEY: '', LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false', SLS_TELEMETRY_DISABLED: '1',
    SERVERLESS_ACCESS_KEY: '', AWS_ACCESS_KEY_ID: 'synthetic-access', AWS_SECRET_ACCESS_KEY: 'synthetic-secret', AWS_SESSION_TOKEN: '', AWS_EC2_METADATA_DISABLED: 'true',
    TS_NODE_PROJECT: path.join(cwd, 'tsconfig.json'), DOCUMENT_STORAGE_POLICY_ARN: '', DOCUMENT_BUCKET_NAME: '', DOCUMENT_BUCKET_OWNER: '', DOCUMENT_BUCKET_REGION: '',
  };
  for (const name of ['AI_CLASSIFICATION_ENABLED','AI_ASSISTANT_ENABLED','AI_REVIEW_JOBS_ENABLED','AI_EMBEDDINGS_ENABLED','AI_SEMANTIC_SEARCH_ENABLED','DOCUMENT_UPLOADS_ENABLED','DOCUMENT_CLEANUP_ENABLED','DOCUMENT_EXTRACTION_ENABLED','DOCUMENT_RECOVERY_ENABLED','AI_DOCUMENT_EMBEDDINGS_ENABLED','AI_DOCUMENT_SEARCH_ENABLED','AI_TRACE_EXPORT_ENABLED']) env[name] = 'false';
  env.FIREBASE_SERVICE_ACCOUNT_KEY = JSON.stringify({ project_id: 'security-package', client_email: 'build@security-package.iam.gserviceaccount.com',
    private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  await fs.writeFile(config, "require('ts-node/register/transpile-only'); require('tsconfig-paths/register'); const loaded = require('./serverless.ts'); const config = loaded.default || loaded; delete config.org; delete config.app; module.exports = config;\n", { flag: 'wx' });
  try {
    await run(['scripts/build-document-worker.cjs'], env);
    await run([require.resolve('serverless/bin/serverless', { paths: [cwd] }), 'package', '--config', path.basename(config), '--stage', 'security-check'], env);
    await run(['scripts/check-package.cjs'], env);
  } finally { await fs.unlink(config); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
