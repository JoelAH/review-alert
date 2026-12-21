const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const decompress = require('decompress');
const AdmZip = require('adm-zip');
const tar = require('tar');
const simpleGit = require('simple-git');
(async () => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'arq-tooling-'));
  try {
    const archive = new AdmZip(); archive.addFile('nested/sample.txt', Buffer.from('synthetic security fixture'));
    const output = path.join(scratch, 'zip');
    const files = await decompress(archive.toBuffer(), output, { strip: 1 });
    assert.equal(await fs.readFile(path.join(output, 'sample.txt'), 'utf8'), 'synthetic security fixture');
    assert.equal(files[0].path, 'sample.txt');
    const noOutput = await decompress(archive.toBuffer(), { strip: 1 });
    assert.equal(noOutput[0].data.toString(), 'synthetic security fixture');
    const tarPath = path.join(scratch, 'sample.tgz');
    await tar.c({ gzip: true, cwd: output, file: tarPath }, ['sample.txt']);
    await decompress(tarPath, path.join(scratch, 'tar'));
    assert.equal(await fs.readFile(path.join(scratch, 'tar', 'sample.txt'), 'utf8'), 'synthetic security fixture');
    assert.equal(typeof simpleGit, 'function');
    assert.equal(await simpleGit(process.cwd()).checkIsRepo(), true);
    console.log('Security tooling compatibility: ZIP Buffer, strip, in-memory output, tar.gz and Git API passed.');
  } finally { await fs.rm(scratch, { recursive: true, force: true }); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
