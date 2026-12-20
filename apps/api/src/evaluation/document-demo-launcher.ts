import mongoose, { Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { constants, openSync, closeSync, fstatSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { authenticateSession } from '../libs/security/auth';
import { DOCUMENT_DEMO, stagingSettings } from './document-staging';

const marker = 'document-demo-fixture-v1';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
type Database = NonNullable<typeof mongoose.connection.db>;

export function launcherArguments(args: string[]) {
  if (args.length === 1 && args[0] === '--plan') return { mode: 'plan' as const };
  if (args.length !== 5 || args[0] !== '--prepare' || args[1] !== '--session-file' || args[3] !== '--out' ||
      !isAbsolute(args[2]) || !isAbsolute(args[4]) || args[2] === args[4]) throw new Error('EXPLICIT_PREPARATION_ARGUMENTS_REQUIRED');
  return { mode: 'prepare' as const, sessionFile: args[2], out: args[4] };
}

// Never accept credentials in argv, output, a URL or a checked-in config file.
export function readSessionCookie(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.() || stat.size < 1 || stat.size > 12000) throw new Error('PRIVATE_SESSION_FILE_REQUIRED');
    const cookie = readFileSync(fd, 'utf8').trim();
    if (!cookie || cookie.length > 12000 || /\s/.test(cookie)) throw new Error('INVALID_SESSION_FILE');
    return cookie;
  } finally { closeSync(fd); }
}

export function fixtureForActor(uid: string) {
  if (!uid || uid.length > 128) throw new Error('VERIFIED_ACTOR_REQUIRED');
  const actorHash = digest(uid);
  return { _id: new Types.ObjectId(digest(`${marker}:tenant:${actorHash}`).slice(0, 24)), uid,
    email: 'document-demo@example.invalid', documentDemoFixture: marker, documentDemoActorHash: actorHash,
    apps: [{ _id: new Types.ObjectId(digest(`${marker}:app:${actorHash}`).slice(0, 24)),
      store: 'GooglePlay', appId: 'synthetic.document.demo', url: 'https://example.invalid/document-demo' }] };
}

/** Native insert-only setup; never overwrite an existing login, app or fixture. */
export async function prepareDemoIdentity(db: Database, verifiedUid: string, ceiling: number) {
  if (db.databaseName !== DOCUMENT_DEMO.database) throw new Error('ISOLATED_DATABASE_REQUIRED');
  if (!Number.isSafeInteger(ceiling) || ceiling < 1) throw new Error('EXPLICIT_STORAGE_ALLOCATION_REQUIRED');
  const fixture = fixtureForActor(verifiedUid), users = db.collection('users');
  const stats = await db.command({ dbStats: 1, scale: 1, maxTimeMS: 2000 });
  const used = stats.dataSize + stats.indexSize;
  if (!Number.isFinite(used) || used < 0 || used + 16384 >= ceiling * 0.7) throw new Error('STORAGE_HEADROOM_REQUIRED');
  const read = () => users.findOne({ $or: [{ _id: fixture._id }, { uid: verifiedUid }] }, { maxTimeMS: 2000 });
  const matches = (row: any) => row && String(row._id) === String(fixture._id) && row.uid === verifiedUid &&
    row.email === fixture.email && row.documentDemoFixture === marker && row.documentDemoActorHash === fixture.documentDemoActorHash &&
    Array.isArray(row.apps) && row.apps.length === 1 && Object.entries(fixture.apps[0]).every(([key, value]) => String(row.apps[0][key]) === String(value));
  let existing = await read();
  let inserted = false;
  if (existing && !matches(existing)) throw new Error('EXISTING_IDENTITY_REQUIRES_REVIEW');
  if (!existing) {
    try { await users.insertOne({ ...fixture, createdAt: new Date(), updatedAt: new Date() }); inserted = true; }
    catch (error) {
      // Only the unique-ID collision has a safe read-and-verify path. An unknown
      // write outcome stops; never issue an automatic second insert.
      if ((error as { code?: number }).code !== 11000) throw new Error('FIXTURE_INSERT_UNCERTAIN');
    }
    existing = await read();
    if (!matches(existing)) throw new Error('FIXTURE_IDENTITY_UNCONFIRMED');
  }
  return { database: DOCUMENT_DEMO.database, tenantId: String(fixture._id), appId: String(fixture.apps[0]._id),
    actorHash: fixture.documentDemoActorHash, fixtureMarker: marker, inserted };
}

export function launcherPlan() {
  return { feature: '07D9 authenticated local fixture launcher', database: DOCUMENT_DEMO.database,
    writes: ['At most one synthetic users record with one embedded synthetic app; existing records are never edited.'],
    authentication: 'Existing revocation-checked Firebase session verifier; credential read from an owner-only local file.',
    paidExecutionSupported: false, modelApiCalls: 0, externalWrites: 0,
    remaining: ['Authenticated browser/server launch, real sample upload/extraction and scoped cleanup.',
      'Concrete approval and launch of the bounded AI demo through the 07D8 adapter.'],
    evaluationCompatibility: 'Existing review evaluator deliberately rejects non-review fixtures in users. Remove this exact fixture after demo cleanup before rerunning it; no bypass is added.',
  };
}

export async function main(args = process.argv.slice(2)) {
  const parsed = launcherArguments(args);
  if (parsed.mode === 'plan') { const plan = launcherPlan(); console.log(JSON.stringify(plan, null, 2)); return plan; }
  if (process.env.DOCUMENT_STAGING_FIXTURE_APPROVED !== 'true' || process.env.NODE_ENV !== 'development' || process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error('EXPLICIT_LOCAL_FIXTURE_APPROVAL_REQUIRED');
  const settings = stagingSettings();
  if (!settings.ceiling) throw new Error('EXPLICIT_STORAGE_ALLOCATION_REQUIRED');
  if (mongoose.connection.readyState !== 0) throw new Error('DEDICATED_PROCESS_REQUIRED');
  const cookie = readSessionCookie(parsed.sessionFile);
  // Reserve output before authentication or DB work. Never overwrite a manifest.
  const fd = openSync(parsed.out, 'wx', 0o600);
  try {
    const uid = await authenticateSession({ authorization: `Bearer ${cookie}` });
    await mongoose.connect(settings.uri, { dbName: DOCUMENT_DEMO.database, autoCreate: false, autoIndex: false,
      serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 3000, retryReads: false, retryWrites: false });
    const identity = await prepareDemoIdentity(mongoose.connection.db!, uid, settings.ceiling);
    const report = { feature: '07D9 authenticated local fixture launcher', prepared: true, ...identity,
      paidExecutionApproved: false, paidExecutionSupported: false, modelApiCalls: 0,
      next: 'Use the synthetic app for the fixed sample upload; no document or budget ledger was created by this command.' };
    writeFileSync(fd, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
    return report;
  } catch {
    writeFileSync(fd, JSON.stringify({ prepared: false, modelApiCalls: 0, paidExecutionSupported: false,
      writeOutcome: 'Inspect the exact scoped fixture before retrying; no automatic cleanup or retry.' }) + '\n');
    throw new Error('LOCAL_FIXTURE_PREPARATION_FAILED');
  } finally { closeSync(fd); await mongoose.disconnect().catch(() => undefined); }
}
if (require.main === module) {
  require('dotenv').config();
  main().catch(() => { console.error('Local fixture preparation failed; raw errors and credentials are omitted.'); process.exitCode = 1; });
}
