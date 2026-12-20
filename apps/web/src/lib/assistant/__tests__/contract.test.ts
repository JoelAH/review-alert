import { parseAssistantRun } from '../contract';
const app = 'a'.repeat(24), id = 'b'.repeat(64);
const run = () => ({ runId: id, status: 'completed', actorUid: 'must-strip', result: { insufficientEvidence: false,
  claims: [{ text: 'Login fails offline.', evidenceIds: ['E1'] }], evidence: [{ id: 'E1', kind: 'review', text: '<script>unsafe()</script>',
    reference: { appId: app, reviewId: 'c'.repeat(24), url: 'https://evil.example', contentHash: 'hash' } }],
  statistics: { total: 2, dateFrom: '2026-11-01T00:00:00Z', dateTo: '2026-12-01T00:00:00Z' } } });
it('strips internal metadata and arbitrary links while preserving plain evidence', () => {
  const parsed = parseAssistantRun(run(), [app]); expect(parsed?.result?.statistics.total).toBe(2);
  expect(JSON.stringify(parsed)).not.toMatch(/must-strip|evil.example|contentHash/);
  expect(parsed?.result?.evidence[0].text).toContain('<script>');
});
it('rejects foreign app references, fabricated citations and oversized outputs', () => {
  const foreign = run(); foreign.result.evidence[0].reference.appId = 'f'.repeat(24); expect(parseAssistantRun(foreign, [app])).toBeNull();
  const fabricated = run(); fabricated.result.claims[0].evidenceIds = ['E2']; expect(parseAssistantRun(fabricated, [app])).toBeNull();
  const long = run(); long.result.evidence[0].text = 'x'.repeat(2001); expect(parseAssistantRun(long, [app])).toBeNull();
});
