// Bundle exactly as a Node 22 CommonJS artifact, outside the repository.
// No dotenv, AWS, database or provider credentials are loaded.
const { build } = require('esbuild');
const { mkdtempSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

async function main() {
  if (process.versions.node.split('.')[0] !== '22') throw new Error('Run this check with Node 22 (the Lambda runtime).');
  const dir = mkdtempSync(join(resolve(__dirname, '..'), '.mcp-compat-'));
  try {
    const output = join(dir, 'compatibility.cjs');
    await build({
      absWorkingDir: resolve(__dirname, '..'), entryPoints: ['compatibility/mcp/check.ts'],
      // Keep package exports intact. esbuild 0.21's flattened bundle fails during
      // Zod initialization; Node 22 can load the packages' own CJS/ESM exports.
      outfile: output, bundle: true, packages: 'external', platform: 'node', format: 'cjs', target: 'node22',
      logLevel: 'warning',
    });
    const result = spawnSync(process.execPath, ['--test', output], {
      stdio: 'inherit', timeout: 45_000,
      env: { PATH: process.env.PATH, NODE_ENV: 'test', LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false' },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`MCP compatibility checks failed (${result.status})`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
