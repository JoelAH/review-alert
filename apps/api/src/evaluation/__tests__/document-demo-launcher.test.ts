const authenticate = jest.fn();
jest.mock('../../libs/security/auth', () => ({ authenticateSession: authenticate }));
const { launcherArguments, readSessionCookie, fixtureForActor, prepareDemoIdentity, launcherPlan, main } = require('../document-demo-launcher');
import mongoose from 'mongoose';
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let directory: string, original: NodeJS.ProcessEnv;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'document-launcher-')); original = { ...process.env };
  authenticate.mockReset(); jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { process.env = original; rmSync(directory, { recursive: true, force: true }); });
function database(existing?: any) {
  let row = existing;
  const findOne = jest.fn(async () => row), insertOne = jest.fn(async value => { row = value; });
  const db = { databaseName: 'appalert_test', command: jest.fn(async () => ({ dataSize: 100, indexSize: 100 })),
    collection: jest.fn((_name: string) => ({ findOne, insertOne })) };
  return { db, findOne, insertOne, row: () => row };
}
it('has only offline planning and explicit preparation modes, with no paid run mode', async () => {
  expect(launcherArguments(['--plan'])).toEqual({ mode: 'plan' });
  for (const args of [['--run'], ['--prepare'], ['--prepare', '--session-file', 'relative', '--out', '/tmp/report'],
    ['--prepare', '--session-file', '/tmp/same', '--out', '/tmp/same']]) expect(() => launcherArguments(args)).toThrow();
  const connect = jest.spyOn(mongoose, 'connect');
  expect(await main(['--plan'])).toMatchObject({ modelApiCalls: 0, externalWrites: 0, paidExecutionSupported: false });
  expect(connect).not.toHaveBeenCalled(); expect(authenticate).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
});
it('reads only an owner-private regular session file and rejects public files, symlinks and invalid contents', () => {
  const path = join(directory, 'session'); writeFileSync(path, 'synthetic-session-cookie\n', { mode: 0o600 });
  expect(readSessionCookie(path)).toBe('synthetic-session-cookie');
  chmodSync(path, 0o644); expect(() => readSessionCookie(path)).toThrow('PRIVATE_SESSION_FILE_REQUIRED');
  chmodSync(path, 0o600); const link = join(directory, 'link'); symlinkSync(path, link);
  expect(() => readSessionCookie(link)).toThrow();
  for (const contents of ['', 'bad session', 'x'.repeat(12001)]) {
    writeFileSync(path, contents); expect(() => readSessionCookie(path)).toThrow();
  }
});
it('derives a stable scoped fixture without copying personal information', () => {
  const first = fixtureForActor('verified-uid'); expect(fixtureForActor('verified-uid')).toEqual(first);
  expect(fixtureForActor('other-uid')._id).not.toEqual(first._id);
  expect(first.email).toBe('document-demo@example.invalid'); expect(first.apps).toHaveLength(1);
  expect(() => fixtureForActor('')).toThrow('VERIFIED_ACTOR_REQUIRED');
});
it('inserts one synthetic user/app and reuses it without any update or reinsert', async () => {
  const state = database();
  expect(await prepareDemoIdentity(state.db, 'verified-uid', 16777216)).toMatchObject({ inserted: true, database: 'appalert_test' });
  expect(await prepareDemoIdentity(state.db, 'verified-uid', 16777216)).toMatchObject({ inserted: false });
  expect(state.insertOne).toHaveBeenCalledTimes(1); expect(state.db.collection.mock.calls.every(([name]) => name === 'users')).toBe(true);
});
it('refuses existing identities, edited fixtures and wrong databases without writes', async () => {
  for (const existing of [{ uid: 'verified-uid' }, { ...fixtureForActor('verified-uid'), apps: [] },
    { ...fixtureForActor('verified-uid'), documentDemoFixture: 'other' }]) {
    const state = database(existing);
    await expect(prepareDemoIdentity(state.db, 'verified-uid', 16777216)).rejects.toThrow('EXISTING_IDENTITY_REQUIRES_REVIEW');
    expect(state.insertOne).not.toHaveBeenCalled();
  }
  const state = database();
  await expect(prepareDemoIdentity({ ...state.db, databaseName: 'appalert' }, 'verified-uid', 16777216)).rejects.toThrow('ISOLATED_DATABASE_REQUIRED');
  expect(state.insertOne).not.toHaveBeenCalled();
});
it('requires measured storage headroom before writing', async () => {
  const state = database(); state.db.command.mockResolvedValue({ dataSize: 16777216, indexSize: 0 });
  await expect(prepareDemoIdentity(state.db, 'verified-uid', 16777216)).rejects.toThrow('STORAGE_HEADROOM_REQUIRED');
  await expect(prepareDemoIdentity(state.db, 'verified-uid', 0)).rejects.toThrow('EXPLICIT_STORAGE_ALLOCATION_REQUIRED');
  expect(state.insertOne).not.toHaveBeenCalled();
});
it('stops on an ambiguous insert instead of retrying or overwriting', async () => {
  const state = database(); state.insertOne.mockRejectedValueOnce(new Error('secret DB response'));
  await expect(prepareDemoIdentity(state.db, 'verified-uid', 16777216)).rejects.toThrow('FIXTURE_INSERT_UNCERTAIN');
  expect(state.insertOne).toHaveBeenCalledTimes(1);
});
it('verifies duplicate-key races rather than assuming insertion succeeded', async () => {
  const state = database(); state.insertOne.mockRejectedValueOnce({ code: 11000 });
  state.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(fixtureForActor('verified-uid'));
  expect(await prepareDemoIdentity(state.db, 'verified-uid', 16777216)).toMatchObject({ inserted: false });
});
it('fails before connecting when local approval is missing', async () => {
  const connect = jest.spyOn(mongoose, 'connect');
  await expect(main(['--prepare', '--session-file', join(directory, 'session'), '--out', join(directory, 'report')])).rejects.toThrow('EXPLICIT_LOCAL_FIXTURE_APPROVAL_REQUIRED');
  expect(connect).not.toHaveBeenCalled(); expect(authenticate).not.toHaveBeenCalled();
});
it('authenticates before connecting and writes only a sanitized failure report on rejection', async () => {
  Object.assign(process.env, { DOCUMENT_STAGING_FIXTURE_APPROVED: 'true', NODE_ENV: 'development', DOCUMENT_STAGING_CHECK_ENABLED: 'true',
    DOCUMENT_STAGING_DB_URI: 'mongodb://127.0.0.1:1/appalert_test', AI_EMBEDDING_MAX_DB_BYTES: '16777216',
    DOCUMENT_BUCKET_NAME: 'appreviewquest-docs-123456789012-us-east-1-dev', DOCUMENT_BUCKET_REGION: 'us-east-1', DOCUMENT_BUCKET_OWNER: '123456789012' });
  const session = join(directory, 'session'), out = join(directory, 'report'); writeFileSync(session, 'synthetic-session-cookie', { mode: 0o600 });
  authenticate.mockRejectedValueOnce(new Error('secret authentication response'));
  const connect = jest.spyOn(mongoose, 'connect'), disconnect = jest.spyOn(mongoose, 'disconnect').mockResolvedValue(undefined);
  await expect(main(['--prepare', '--session-file', session, '--out', out])).rejects.toThrow('LOCAL_FIXTURE_PREPARATION_FAILED');
  expect(authenticate).toHaveBeenCalledWith({ authorization: 'Bearer synthetic-session-cookie' });
  expect(connect).not.toHaveBeenCalled(); expect(disconnect).toHaveBeenCalled();
  expect(readFileSync(out, 'utf8')).not.toMatch(/secret|synthetic-session-cookie/);
  expect(launcherPlan().paidExecutionSupported).toBe(false);
});
it('connects explicitly to the isolated database with indexing and retries off, and saves a credential-free manifest', async () => {
  Object.assign(process.env, { DOCUMENT_STAGING_FIXTURE_APPROVED: 'true', NODE_ENV: 'development', DOCUMENT_STAGING_CHECK_ENABLED: 'true',
    DOCUMENT_STAGING_DB_URI: 'mongodb://127.0.0.1:1/appalert_test', AI_EMBEDDING_MAX_DB_BYTES: '16777216',
    DOCUMENT_BUCKET_NAME: 'appreviewquest-docs-123456789012-us-east-1-dev', DOCUMENT_BUCKET_REGION: 'us-east-1', DOCUMENT_BUCKET_OWNER: '123456789012' });
  const session = join(directory, 'session'), out = join(directory, 'report'); writeFileSync(session, 'synthetic-session-cookie', { mode: 0o600 });
  const state = database(), previous = mongoose.connection.db;
  authenticate.mockResolvedValueOnce('verified-uid');
  const connect = jest.spyOn(mongoose, 'connect').mockImplementation(async () => { (mongoose.connection as any).db = state.db; return mongoose; });
  jest.spyOn(mongoose, 'disconnect').mockResolvedValue(undefined);
  try {
    expect(await main(['--prepare', '--session-file', session, '--out', out])).toMatchObject({ prepared: true, inserted: true, modelApiCalls: 0 });
    expect(connect).toHaveBeenCalledWith(process.env.DOCUMENT_STAGING_DB_URI, expect.objectContaining({ dbName: 'appalert_test',
      autoIndex: false, autoCreate: false, retryReads: false, retryWrites: false }));
    expect(authenticate.mock.invocationCallOrder[0]).toBeLessThan(connect.mock.invocationCallOrder[0]);
    expect(readFileSync(out, 'utf8')).not.toMatch(/verified-uid|synthetic-session-cookie|mongodb:/);
    expect(global.fetch).not.toHaveBeenCalled();
  } finally { (mongoose.connection as any).db = previous; }
});
export {};
