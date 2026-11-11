import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hash } from '../../libs/ingestion/identity';
import { retrievalCorpus, retrievalDataset, seedReviewId, RETRIEVAL_LABEL_STATUS } from '../retrieval-dataset';
import { predictionTemplate, scoreRetrievalPredictions, RetrievalPredictions } from '../retrieval-score';
import { main } from '../retrieval-cli';

const oracle = (): RetrievalPredictions => ({ ...predictionTemplate(), predictions: retrievalDataset.map(c => ({
  caseId: c.caseId, reviewIds: [...c.relevantReviewIds], ...(c.expectedError ? { errorCode: c.expectedError } : {}),
})) });
function replace(caseId: string, reviewIds: string[]) {
  const file = oracle(); file.predictions.find(p => p.caseId === caseId)!.reviewIds = reviewIds; return file;
}
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'appreviewquest-retrieval-eval-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it('has 30 unique readable cases with only eligible in-scope gold labels and no human-review claim', () => {
  expect(retrievalDataset).toHaveLength(30);
  expect(new Set(retrievalDataset.map(c => c.caseId)).size).toBe(30);
  expect(new Set(retrievalCorpus.map(r => r.reviewId)).size).toBe(retrievalCorpus.length);
  expect(RETRIEVAL_LABEL_STATUS).toBe('pending-human-review');
  for (const c of retrievalDataset) for (const id of c.relevantReviewIds) {
    const r = retrievalCorpus.find(row => row.reviewId === id)!;
    expect(r).toBeDefined(); expect(r.eligible).toBe(true); expect(r.tenantId).toBe(c.tenantId);
    expect(c.appIds).toContain(r.appId); expect(c.relevantReviewIds.length).toBeLessThanOrEqual(6);
    if (c.filters?.rating) expect(r.rating).toBe(c.filters.rating);
    if (c.filters?.appVersion) expect(r.appVersion).toBe(c.filters.appVersion);
  }
});
it('scores an oracle accurately but never grants production approval', () => {
  const report = scoreRetrievalPredictions(oracle());
  expect(report).toMatchObject({ count: 30, positiveCases: 27, negativeCases: 2, denialCases: 1,
    productionGateEligible: false, diagnosticTargetsMet: true,
    metrics: { recallAt6: 1, mrrAt6: 1, scopeViolations: 0, completionRate: 1, emptyResultAccuracy: 1, denialAccuracy: 1 } });
  expect(report.rows.find(r => r.caseId === 'login-freeze')!.precisionAt6).toBeCloseTo(1 / 6);
  expect(report.rows.find(r => r.caseId === 'login-umbrella')!.precisionAt6).toBeCloseTo(4 / 6);
});
it('still scores the original pre-cutoff Atlas baseline with its original hash', () => {
  const baseline = JSON.parse(readFileSync(join(__dirname, '../../../../../docs/benchmarks/FEATURE_06F_ATLAS_RESULT.json'), 'utf8'));
  const report = scoreRetrievalPredictions(baseline.predictions);
  expect(report.settings.minScore).toBeUndefined();
  expect(report.metrics.recallAt6).toBe(1); expect(report.metrics.emptyResultAccuracy).toBe(0.5);
});
it('computes rank, fixed-denominator precision, and partial recall from known rankings', () => {
  const file = replace('login-freeze', [seedReviewId(14), seedReviewId(1)]);
  file.predictions.find(p => p.caseId === 'login-umbrella')!.reviewIds = [seedReviewId(1), seedReviewId(2)];
  const report = scoreRetrievalPredictions(file);
  expect(report.rows.find(r => r.caseId === 'login-freeze')).toMatchObject({ recallAt6: 1, reciprocalRankAt6: 0.5, precisionAt6: 1 / 6 });
  expect(report.rows.find(r => r.caseId === 'login-umbrella')).toMatchObject({ recallAt6: 0.5, precisionAt6: 2 / 6 });
});
it('counts missing and errored cases as failures without silently dropping them', () => {
  const file = oracle(); file.predictions = file.predictions.filter(p => p.caseId !== 'login-freeze');
  file.predictions.find(p => p.caseId === 'no-evidence')!.errorCode = 'UNAVAILABLE';
  const report = scoreRetrievalPredictions(file);
  expect(report.metrics.completionRate).toBe(28 / 30); expect(report.metrics.recallAt6).toBe(26 / 27);
  expect(report.metrics.emptyResultAccuracy).toBe(0.5); expect(report.diagnosticTargetsMet).toBe(false);
});
it.each([
  ['login-freeze', 16], // Foreign tenant.
  ['login-freeze', 17], // Other owned app outside requested scope.
  ['login-freeze', 18], // Stale vector.
  ['login-freeze', 19], // Deleted source.
  ['night-reading', 14], // Wrong rating.
  ['login-v23', 12], // Wrong version.
  ['login-freeze', 999], // Unknown/invented review.
] as const)('counts forbidden/invalid evidence in %s as a hard failure (%s)', (caseId, id) => {
  const report = scoreRetrievalPredictions(replace(caseId, [seedReviewId(id)]));
  expect(report.metrics.scopeViolations).toBe(1); expect(report.diagnosticTargetsMet).toBe(false);
  expect(report.rows.find(r => r.caseId === caseId)!.recallAt6).toBe(0);
});
it('requires an actual recorded denial, not a missing or empty successful response', () => {
  const file = oracle(); delete file.predictions.find(p => p.caseId === 'foreign-app-denied')!.errorCode;
  const report = scoreRetrievalPredictions(file);
  expect(report.metrics.denialAccuracy).toBe(0); expect(report.diagnosticTargetsMet).toBe(false);
});
it('does not treat unrelated authorized reviews as evidence for negative cases', () => {
  const report = scoreRetrievalPredictions(replace('no-evidence', [seedReviewId(1)]));
  expect(report.metrics.scopeViolations).toBe(0); expect(report.metrics.emptyResultAccuracy).toBe(0.5);
  expect(report.diagnosticTargetsMet).toBe(false);
});
it.each(['duplicate-case', 'unknown-case', 'duplicate-review', 'too-many', 'hash', 'settings-hash', 'error-with-hits', 'extra-field'])('rejects malformed input: %s', reason => {
  const file: any = oracle();
  if (reason === 'duplicate-case') file.predictions.push(file.predictions[0]);
  if (reason === 'unknown-case') file.predictions[0].caseId = 'invented';
  if (reason === 'duplicate-review') file.predictions[0].reviewIds.push(file.predictions[0].reviewIds[0]);
  if (reason === 'too-many') file.predictions[0].reviewIds = Array(7).fill(seedReviewId(1));
  if (reason === 'hash') file.datasetHash = 'f'.repeat(64);
  if (reason === 'settings-hash') file.settings = { ...file.settings, numCandidates: file.settings.numCandidates + 1 };
  if (reason === 'error-with-hits') file.predictions[0].errorCode = 'FORBIDDEN';
  if (reason === 'extra-field') file.predictions[0].reviewText = 'private-content';
  expect(() => scoreRetrievalPredictions(file)).toThrow();
});
it('prints a free offline smoke result with no benchmark approval and no raw corpus/query text', async () => {
  const report: any = await main([]);
  expect(report).toMatchObject({ mode: 'harness-smoke', provenance: 'oracle-fixture', diagnosticTargetsMet: null, productionGateEligible: false });
  expect(report.notice).toContain('NO SEARCH OR MODEL');
  const output = JSON.stringify((console.log as jest.Mock).mock.calls);
  expect(output).not.toContain(retrievalCorpus[0].text); expect(output).not.toContain(retrievalDataset[0].query);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('writes a restrictive-permission NOT_RUN template, scores imported rankings, and recomputes baseline deltas', async () => {
  const templatePath = join(dir, 'template.json');
  await main(['--template', '--out', templatePath]);
  const template = JSON.parse(readFileSync(templatePath, 'utf8'));
  expect(template.predictions.every((p: any) => p.errorCode === 'NOT_RUN')).toBe(true);
  const predictions = join(dir, 'current.json'), baseline = join(dir, 'baseline.json');
  const current = oracle(), prior = replace('login-freeze', []);
  prior.settings = { ...prior.settings, numCandidates: 50 }; prior.settingsHash = hash(prior.settings);
  writeFileSync(predictions, JSON.stringify(current)); writeFileSync(baseline, JSON.stringify(prior));
  const report: any = await main(['--predictions', predictions, '--baseline', baseline]);
  expect(report).toMatchObject({ mode: 'offline-score', provenance: 'unverified-import', productionGateEligible: false,
    comparison: { settingsChanged: true } });
  expect(report.comparison.delta.recallAt6).toBeCloseTo(1 / 27);
  expect(global.fetch).not.toHaveBeenCalled();
});
it('does not overwrite an existing prediction/baseline/output file', async () => {
  const path = join(dir, 'keep.json'); writeFileSync(path, 'keep this file');
  await expect(main(['--template', '--out', path])).rejects.toThrow();
  expect(readFileSync(path, 'utf8')).toBe('keep this file');
});
it.each([['--live'], ['--baseline', 'file.json'], ['--template', '--predictions', 'file.json'], ['--out'], ['--template', '--template']])('rejects unsupported/live or ambiguous arguments before external work: %j', async (...args: string[]) => {
  await expect(main(args)).rejects.toThrow(); expect(global.fetch).not.toHaveBeenCalled();
});
it('bounds imported files before parsing', async () => {
  const path = join(dir, 'large.json'); writeFileSync(path, ' '.repeat(1048577));
  await expect(main(['--predictions', path])).rejects.toThrow('PREDICTIONS_TOO_LARGE');
});
