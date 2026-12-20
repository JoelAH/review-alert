// Isolated release checks: never use production credentials or a reachable database.
const { spawn } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', DB_URI: 'mongodb://127.0.0.1:1/security_build',
  OPENAI_API_KEY: '', EMAIL_API_KEY: '', LEMONSQUEEZY_API_KEY: '', LEMONSQUEEZY_WEBHOOK_SECRET: 'synthetic-smoke-secret',
  LEMONSQUEEZY_STORE_ID: '10', LEMONSQUEEZY_VARIANT_ID: '20', LEMONSQUEEZY_TEST_MODE: 'false',
  BACKEND_API_KEY: '', REVIEW_API_URL: 'https://example.invalid', LANGSMITH_API_KEY: '', LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false',
  AI_ASSISTANT_ENABLED: 'false', DOCUMENTS_UI_ENABLED: 'false', AI_SEMANTIC_SEARCH_ENABLED: 'false', DOCUMENT_DEMO_BROWSER_ENABLED: 'false', DASHBOARD_DESIGN_PREVIEW: 'false',
  NEXT_PUBLIC_FIREBASE_API_KEY: 'security-build-key', NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'security-build', NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'security-build.example.invalid',
  NEXT_PUBLIC_FIREBASE_APP_ID: 'security-build', NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'security-build.example.invalid', NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '123456789', NEXT_PUBLIC_MEASUREMENT_ID: '',
};
env.FIREBASE_SERVICE_ACCOUNT_KEY = JSON.stringify({ project_id: 'security-build', client_email: 'build@security-build.iam.gserviceaccount.com',
  private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const next = require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] });
const options = { cwd: path.join(root, 'apps/web'), env };
async function build() {
  const child = spawn(process.execPath, [next, 'build'], { ...options, stdio: 'inherit' });
  await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error('Production build failed'))); });
}
async function smoke() {
  const port = Number(process.env.ARQ_SMOKE_PORT || '8012'), base = `http://127.0.0.1:${port}`;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid smoke port');
  const child = spawn(process.execPath, [next, 'start', '-H', '127.0.0.1', '-p', String(port)], { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let exited = false, output = '';
  child.on('exit', () => { exited = true; }); child.on('error', () => { exited = true; });
  child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (exited) throw new Error(output.slice(-1200) || 'Smoke server exited');
      if (output.includes('Ready in')) { ready = true; break; }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!ready) throw new Error('Smoke server did not become ready');
    const check = async (url, status, options = {}) => {
      const response = await fetch(base + url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, status, url); await response.body?.cancel();
    };
    await check('/', 200); await check('/login', 200); await check('/dashboard/feed', 307);
    await check('/api/reviews', 401); await check('/design-preview', 404); await check('/document-demo', 404);
    await check('/api/webhooks/lemonsqueezy', 401, { method: 'POST', body: '{}', headers: { 'X-Signature': '0'.repeat(64) } });
    console.log('Isolated production smoke: 7 public/authentication/demo/webhook checks passed.');
  } finally {
    child.kill('SIGTERM');
    if (!exited) await new Promise(resolve => { child.once('exit', resolve); setTimeout(resolve, 3000).unref(); });
  }
}
(async () => { if (!process.argv.includes('--smoke-only')) await build(); await smoke(); })().catch(error => { console.error(error.message); process.exitCode = 1; });
