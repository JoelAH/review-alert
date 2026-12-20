import { EventEmitter } from 'node:events';
const workers: any[] = [];
jest.mock('node:worker_threads', () => ({ Worker: class extends EventEmitter {
  stdout = { resume: jest.fn() }; stderr = { resume: jest.fn() };
  terminate = jest.fn().mockResolvedValue(1);
  constructor(public path: string, public options: any) { super(); workers.push(this); }
} }));
const { extractDocument } = require('../extraction');
beforeEach(() => { workers.length = 0; jest.useFakeTimers(); });
afterEach(() => jest.useRealTimers());
it('terminates stuck parsers at the hard timeout without sharing environment secrets', async () => {
  const pending = extractDocument(Buffer.from('test'), 'text');
  const rejected = expect(pending).rejects.toMatchObject({ code: 'DOCUMENT_TIMEOUT' });
  expect(workers[0].options.env).toEqual({});
  expect(workers[0].options.resourceLimits.maxOldGenerationSizeMb).toBe(192);
  await jest.advanceTimersByTimeAsync(20000); await rejected;
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
});
it('rejects malformed worker output and sanitizes worker crash messages', async () => {
  const pending = extractDocument(Buffer.from('test'), 'text');
  workers[0].emit('message', { result: { chunks: 'invalid' }, code: 'secret source content' });
  await expect(pending).rejects.toMatchObject({ message: 'DOCUMENT_PARSE_FAILED' });
  const crashed = extractDocument(Buffer.from('test'), 'pdf');
  workers[1].emit('error', new Error('private source text'));
  await expect(crashed).rejects.toMatchObject({ message: 'DOCUMENT_PARSE_FAILED' });
});
export {};
