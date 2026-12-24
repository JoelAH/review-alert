const audit = jest.fn();
const collect = jest.fn();
jest.mock('../../models/audit-log', () => ({ AuditLogModel: { create: audit } }));
jest.mock('../collect', () => ({ collectReviews: collect }));
jest.mock('../../models/review-pipeline', () => ({ ReviewIngestionModel: { updateOne: jest.fn(async () => ({})) } }));
const { ingestApp } = require('../persist');
const { recordDecision } = require('../../review-audit');
const owner = { tenantId: 'tenant', appId: 'app', store: 'GooglePlay', notifyOwner: true };

it.each([[0, 'SCRAPE_COMPLETED'], [1, 'SCRAPE_PARTIAL']])('reports %i skipped rows', async (skipped, event) => {
  collect.mockResolvedValueOnce({ reviews: [], pages: 1, skipped, received: skipped, hasMore: false });
  await ingestApp(owner);
  expect(audit.mock.calls.map(([e]) => e.event)).toEqual(['SCRAPE_STARTED', event]);
  expect(audit.mock.calls[1][0].meta).toMatchObject({ runId: audit.mock.calls[0][0].meta.runId, created: 0, skipped });
});

it('records failed scrapes without exposing upstream errors', async () => {
  collect.mockRejectedValueOnce(new Error('private'));
  await expect(ingestApp(owner)).rejects.toThrow('COLLECTION_FAILED');
  expect(audit.mock.calls[1][0].event).toBe('SCRAPE_FAILED');
  expect(JSON.stringify(audit.mock.calls)).not.toContain('private');
});

it('distinguishes a due alert from a manual import', async () => {
  const previous = process.env.AI_CLASSIFICATION_ENABLED;
  process.env.AI_CLASSIFICATION_ENABLED = 'false';
  try {
    await recordDecision({ aiNotifyPending: true }, 'uid', true, 'run');
    await recordDecision({}, 'uid', false, 'manual');
    expect(audit.mock.calls.map(([e]) => e.event)).toEqual(['CLASSIFICATION_SKIPPED','NOTIFICATION_DUE','CLASSIFICATION_SKIPPED','NOTIFICATION_SKIPPED']);
    expect(audit.mock.calls[3][0].meta.reason).toBe('MANUAL_IMPORT');
  } finally {
    if (previous === undefined) delete process.env.AI_CLASSIFICATION_ENABLED;
    else process.env.AI_CLASSIFICATION_ENABLED = previous;
  }
});
export {};

it('stores the safe Chrome failure reason and upstream status', async () => {
  const { ChromeCollectionError } = require('../chrome-reviews');
  collect.mockRejectedValueOnce(new ChromeCollectionError('CHROME_HTTP', 429));
  await expect(ingestApp({ ...owner, store: 'ChromeExt' })).rejects.toThrow('COLLECTION_FAILED');
  expect(audit.mock.calls[1][0]).toMatchObject({ event: 'SCRAPE_FAILED', meta: { reason: 'CHROME_HTTP', httpStatus: 429 } });
});
