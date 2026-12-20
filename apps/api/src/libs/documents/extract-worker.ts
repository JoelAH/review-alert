import { parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { EXTRACTION_LIMITS as limits, EXTRACTION_PROFILE, ExtractionError } from './extraction-contract';

// This worker parses data, never user code. It receives no credentials. Network
// blocking is defense in depth, not an OS sandbox for a compromised parser.
globalThis.fetch = async () => { throw new Error('Network disabled'); };
for (const name of ['node:http', 'node:https', 'node:net', 'node:tls']) {
  const mod = require(name);
  for (const method of ['request', 'get', 'connect', 'createConnection']) {
    if (method in mod) mod[method] = () => { throw new Error('Network disabled'); };
  }
}
type Section = { text: string; page?: number; heading?: string };
class UnicodeTextSplitter extends RecursiveCharacterTextSplitter {
  protected splitOnSeparator(text: string, separator: string) {
    // LangChain's empty-separator fallback splits UTF-16 code units. Preserve
    // Unicode code points when a long word has no whitespace (emoji/CJK).
    return separator === '' ? Array.from(text) : super.splitOnSeparator(text, separator);
  }
}
const normalize = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
function markdown(text: string): Section[] {
  const result: Section[] = [];
  let lines: string[] = [], heading: string | undefined, fence: string | undefined;
  for (const line of text.split('\n')) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    const title = !fence && /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1];
    if (title) { if (lines.length) result.push({ text: lines.join('\n'), heading }); lines = []; heading = title.slice(0, 300); }
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && /^\s{0,3}(?:`{3,}|~{3,})\s*$/.test(line)) fence = undefined;
    }
    lines.push(line);
  }
  if (lines.length) result.push({ text: lines.join('\n'), heading });
  return result;
}
async function extract() {
  const bytes = new Uint8Array(workerData.bytes);
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new ExtractionError('DOCUMENT_LIMIT');
  let sections: Section[] = [], pageCount = 0, emptyPages: number[] = [];
  if (workerData.format === 'pdf') {
    // Runtime import of our bundled serverless PDF.js; no file/user-provided URL.
    const pdfjs = await import(pathToFileURL(join(__dirname, 'pdfjs.mjs')).href);
    const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false,
      disableFontFace: true, useSystemFonts: false, useWorkerFetch: false,
      disableAutoFetch: true, disableRange: true, disableStream: true, stopAtErrors: true,
      verbosity: 0, maxImageSize: 0, isImageDecoderSupported: false, isOffscreenCanvasSupported: false });
    let pdf: any;
    try {
      pdf = await task.promise;
      const metadata = await pdf.getMetadata();
      if (metadata.info?.EncryptFilterName) throw new ExtractionError('DOCUMENT_ENCRYPTED');
      pageCount = pdf.numPages;
      if (pageCount > limits.pages) throw new ExtractionError('DOCUMENT_LIMIT');
      let total = 0;
      for (let page = 1; page <= pageCount; page++) {
        const handle = await pdf.getPage(page), content = await handle.getTextContent();
        let text = '';
        for (const item of content.items) {
          if (!('str' in item)) continue;
          total += Buffer.byteLength(item.str) + 1;
          if (total > limits.textBytes) throw new ExtractionError('DOCUMENT_LIMIT');
          text += item.str + (item.hasEOL ? '\n' : ' ');
        }
        text = normalize(text);
        if (text) sections.push({ text, page }); else emptyPages.push(page);
        handle.cleanup();
      }
    } catch (error) {
      if (error?.name === 'PasswordException') throw new ExtractionError('DOCUMENT_ENCRYPTED');
      throw error;
    } finally { await task.destroy(); }
  } else {
    if (!['text', 'markdown'].includes(workerData.format)) throw new ExtractionError('DOCUMENT_INVALID');
    let text: string;
    try { text = normalize(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new ExtractionError('DOCUMENT_INVALID'); }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new ExtractionError('DOCUMENT_INVALID');
    sections = workerData.format === 'markdown' ? markdown(text) : [{ text }];
  }
  const textBytes = sections.reduce((sum, section) => sum + Buffer.byteLength(normalize(section.text)), 0);
  if (!textBytes) throw new ExtractionError('DOCUMENT_NO_TEXT');
  if (textBytes > limits.textBytes) throw new ExtractionError('DOCUMENT_LIMIT');
  const splitter = new UnicodeTextSplitter({ chunkSize: limits.chunkBytes, chunkOverlap: limits.overlapBytes,
    lengthFunction: s => Buffer.byteLength(s), separators: ['\n\n', '\n', ' ', ''] });
  const chunks = [];
  for (const section of sections) {
    for (const text of await splitter.splitText(normalize(section.text))) {
      if (Buffer.byteLength(text) > limits.chunkBytes || chunks.length >= limits.chunks) throw new ExtractionError('DOCUMENT_LIMIT');
      chunks.push({ ordinal: chunks.length, text, sha256: createHash('sha256').update(text).digest('hex'),
        ...(section.page ? { page: section.page } : {}), ...(section.heading ? { heading: section.heading } : {}) });
    }
  }
  if (!chunks.length) throw new ExtractionError('DOCUMENT_NO_TEXT');
  return { profile: EXTRACTION_PROFILE, pageCount, emptyPages, textBytes, chunks };
}
extract().then(result => parentPort!.postMessage({ result }), error => {
  parentPort!.postMessage({ code: error instanceof ExtractionError ? error.code : 'DOCUMENT_PARSE_FAILED' });
});
