const { buildSync } = require('esbuild');
const { mkdirSync, copyFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.document-worker');
mkdirSync(output, { recursive: true });
buildSync({ entryPoints: [path.join(root, 'src/libs/documents/extract-worker.ts')],
  outfile: path.join(output, 'extract.cjs'), bundle: true, platform: 'node', target: 'node22', format: 'cjs' });
const pdfDirectory = path.dirname(require.resolve('unpdf'));
copyFileSync(path.join(pdfDirectory, 'pdfjs.mjs'), path.join(output, 'pdfjs.mjs'));
for (const filename of ['LICENSE', 'LICENSE.md']) {
  const source = path.join(pdfDirectory, '..', filename);
  if (existsSync(source)) copyFileSync(source, path.join(output, filename));
}
