import { redirect, notFound } from 'next/navigation';
import mongoose, { Types } from 'mongoose';
import { checkAuth } from '@/lib/services/middleware';
import dbConnect from '@/lib/db/db';
import { getUser } from '@/lib/db/user';
import styles from './audit.module.css';

const labels: Record<string, string> = {
  SCRAPE_STARTED: 'Scrape started', SCRAPE_COMPLETED: 'Scrape completed',
  SCRAPE_PARTIAL: 'Partial scrape', SCRAPE_FAILED: 'Scrape failed',
  NOTIFICATION_DUE: 'Email due', NOTIFICATION_BLOCKED: 'Email blocked',
  NOTIFICATION_SKIPPED: 'Email skipped', NOTIFICATION_ATTEMPT: 'Send attempted',
  NOTIFICATION_ACCEPTED: 'Email accepted by service', NOTIFICATION_FAILED: 'Email rejected',
  NOTIFICATION_UNKNOWN: 'Send outcome unknown',
};
const reasons: Record<string, string> = {
  CLASSIFICATION_DISABLED: 'Review classification is turned off',
  CLASSIFICATION_NOT_ENABLED_FOR_ACCOUNT: 'Classification is unavailable for this account',
  EMAIL_CONFIGURATION: 'Missing email settings or recipient', OLDER_THAN_24H: 'Review older than 24 hours',
  MANUAL_IMPORT: 'Manual imports do not send alerts', NOT_PENDING: 'No pending alert',
  NO_RESPONSE: 'No confirmation from the email service', INVALID_ROWS: 'Invalid reviews skipped',
  DEADLINE: 'Time limit reached', MORE_PAGES: 'More reviews available',
  COLLECTION_FAILED: 'Could not fetch reviews', PROCESSING_FAILED: 'Could not finish processing reviews',
  NO_SENDER: 'Email sender unavailable', OBSOLETE: 'Review changed during processing',
  EMAIL_HTTP_ERROR: 'Email service returned an error',
};
type Params = Record<string, string | string[] | undefined>;

export default async function AuditLog({ searchParams }: { searchParams: Promise<Params> }) {
  const claims = await checkAuth();
  if (!claims?.uid) redirect('/login');
  await dbConnect();
  const user = await getUser(claims.uid);
  if (!user) notFound();
  const params = await searchParams;
  const read = (key: string) => typeof params[key] === 'string' ? params[key] : '';
  const app = read('app'), review = read('review'), before = read('before');
  const kind = read('kind') === 'email' ? 'email' : read('kind') === 'scrape' ? 'scrape' : '';
  const apps = new Map<string, string>();
  for (const item of user.apps) apps.set(String(item._id), item.appName + ' · ' + item.store);
  if ((app && !apps.has(app)) || [review, before].some(id => id && !/^[a-f0-9]{24}$/.test(id))) notFound();
  const events = Object.keys(labels).filter(key => !kind || key.startsWith(kind === 'email' ? 'NOTIFICATION_' : 'SCRAPE_'));
  const rows = await mongoose.connection.collection('auditlogs').find({
    user: user._id, appId: { $in: (app ? [app] : [...apps.keys()]).map(id => new Types.ObjectId(id)) },
    event: { $in: events }, ...(review && { reviewId: new Types.ObjectId(review) }),
    ...(before && { _id: { $lt: new Types.ObjectId(before) } }),
  }, { projection: { appId: 1, reviewId: 1, event: 1, createdAt: 1, meta: 1 }, maxTimeMS: 3000 })
    .sort({ _id: -1 }).limit(31).toArray();
  const link = (extra: Record<string,string>) => '?' + new URLSearchParams({ app, kind, review, ...extra });
  return <section className={styles.log} aria-label="Audit log">
    <form method="get">
      <select name="app" aria-label="Application" defaultValue={app}>
        <option value="">All apps</option>
        {[...apps].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <select name="kind" aria-label="Activity" defaultValue={kind}>
        <option value="">All activity</option><option value="scrape">Review scrapes</option><option value="email">Email alerts</option>
      </select>
      <button type="submit">Apply filters</button>
      <a href={link({})}>Refresh</a><a href="/dashboard/audit-log">Reset</a>
    </form>
    <p>Newest first · Times in UTC · Email acceptance confirms the service received the request. Inbox delivery is unverified.</p>
    {review && <p>Review #{review.slice(-8)} · <a href={link({ review: '' })}>Show all reviews</a></p>}
    {!rows.length && <p>No activity recorded for this selection.</p>}
    <ol>{rows.slice(0,30).map(row => {
      const m = row.meta || {};
      const detail = [m.trigger, typeof m.processed === 'number' &&
        [m.received != null && m.received + ' fetched', m.processed + ' processed', m.created + ' new', m.updated + ' updated',
          m.skipped > 0 && m.skipped + ' skipped'].filter(Boolean).join(' · '),
        m.reason && (reasons[m.reason] || 'Processing unavailable'), m.httpStatus && 'HTTP ' + m.httpStatus,
        m.durationMs != null && m.durationMs + ' ms', m.runId && 'Run ' + String(m.runId).slice(0,8)].filter(Boolean).join(' · ');
      return <li key={String(row._id)}>
        <time dateTime={row.createdAt.toISOString()}>{row.createdAt.toISOString().slice(0,19).replace('T',' ')}</time>
        <div><strong className={/FAILED|BLOCKED|UNKNOWN|PARTIAL/.test(row.event) ? styles.warning : undefined}>{labels[row.event]}</strong>
          <span> · {apps.get(String(row.appId))}</span>
          {row.reviewId && <> · <a href={link({ review: String(row.reviewId), kind: 'email' })}>Review #{String(row.reviewId).slice(-8)}</a></>}
          <small>{detail}</small>
        </div>
      </li>;
    })}</ol>
    {rows.length > 30 && <a href={link({ before: String(rows[29]._id) })}>Older activity →</a>}
  </section>;
}
