import { classificationDataset, LABEL_REVIEW_STATUS } from '../dataset';
import { scorePredictions } from '../score';
import { liveSettings, main, parseArgs } from '../cli';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { datasetHash } from '../score';
import { CLASSIFICATION_PROMPT_VERSION, CLASSIFICATION_SCHEMA_VERSION } from '../../libs/ai/versions';

const oracle = () => classificationDataset.map(c => ({ caseId: c.caseId, output: { id: c.reviewId, ...c.expected, summary: 'Fixture.' } }));

it('has 70 stable unique cases, ten per category, without claiming human review', () => {
  expect(classificationDataset).toHaveLength(70);
  expect(new Set(classificationDataset.map(c => c.reviewId)).size).toBe(70);
  for (const category of new Set(classificationDataset.map(c => c.expected.category))) {
    expect(classificationDataset.filter(c => c.expected.category === category)).toHaveLength(10);
  }
  expect(LABEL_REVIEW_STATUS).toBe('pending-human-review');
});

it('scores perfect oracle fixtures while refusing production approval', () => {
  const report = scorePredictions(classificationDataset, oracle());
  expect(report.schemaAndIdValidity).toBe(1);
  expect(report.metrics.sentiment.macroF1).toBe(1);
  expect(report.metrics.category.macroF1).toBe(1);
  expect(report.metrics.priority.accuracy).toBe(1);
  expect(report.targetsMet).toBe(true);
  expect(report.productionGateEligible).toBe(false);
});

it('counts missing, malformed, or wrong-ID predictions as failures, not omitted samples', () => {
  const predictions = oracle().slice(0, -1);
  predictions[0].output.sentiment = 'POSITIVE'; // Wrong label, but valid schema.
  predictions[1].output.id = 'ffffffffffffffffffffffff';
  predictions[2].output.priority = 'URGENT' as any;
  const report = scorePredictions(classificationDataset, predictions);
  expect(report.count).toBe(70);
  expect(report.valid).toBe(67);
  expect(report.failedCaseIds).toHaveLength(4);
  expect(report.metrics.sentiment.macroF1).toBeLessThan(1);
  expect(report.targetsMet).toBe(false);
});

it('computes precision/recall/F1 correctly on a known confusion case', () => {
  const cases = [classificationDataset[0], classificationDataset[2]];
  const predictions = cases.map(c => ({ caseId: c.caseId, output: { id: c.reviewId, ...c.expected, sentiment: 'POSITIVE', summary: 'Fixture.' } }));
  const report = scorePredictions(cases, predictions);
  expect(report.metrics.sentiment.perLabel.POSITIVE).toMatchObject({ precision: 0.5, recall: 1 });
  expect(report.metrics.sentiment.macroF1).toBeCloseTo(1 / 3);
  expect(report.targetsMet).toBe(false); // A subset is not a complete benchmark.
});

it('rejects duplicate and invented case identifiers', () => {
  expect(() => scorePredictions(classificationDataset, [...oracle(), oracle()[0]])).toThrow();
  expect(() => scorePredictions(classificationDataset, [{ caseId: 'unknown' }])).toThrow();
});

it('runs the default harness without DB, provider, or LangSmith calls and labels it clearly', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const report = await main([]);
  expect(report.mode).toBe('harness-smoke');
  expect(report.targetsMet).toBeNull();
  expect(report.notice).toContain('NO MODEL WAS CALLED');
  expect(global.fetch).not.toHaveBeenCalled();
});

it('requires explicit live mode, an isolated database, and enough reserved tokens for every possible attempt', () => {
  const options = { '--max-cases': '1', '--reserved-token-budget': '40192' };
  const env = { AI_EVAL_ENABLED: 'true', AI_EVAL_DB_URI: 'mongodb://localhost:27017/appreviewquest_evaluation', AI_EVAL_ACTOR_UID: 'evaluation-owner' };
  expect(liveSettings(options, env)).toMatchObject({ count: 1, budget: 40192 });
  expect(() => liveSettings(options, {})).toThrow();
  expect(() => liveSettings(options, { ...env, AI_EVAL_DB_URI: 'mongodb://localhost:27017/production' })).toThrow();
  expect(() => liveSettings({ ...options, '--reserved-token-budget': '20096' }, env)).toThrow();
  expect(() => parseArgs(['--live', '--predictions', '/tmp/fixture.json'])).toThrow();
  expect(() => parseArgs(['--unknown'])).toThrow();
});

it('scores saved predictions and compares the same cases against a prior report offline', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const dir = mkdtempSync(join(tmpdir(), 'appreviewquest-eval-test-'));
  const file = join(dir, 'predictions.json'); const baseline = join(dir, 'baseline.json');
  const envelope = { datasetHash, promptVersion: CLASSIFICATION_PROMPT_VERSION, schemaVersion: CLASSIFICATION_SCHEMA_VERSION,
    model: 'test-fixture', predictions: oracle() };
  try {
    writeFileSync(file, JSON.stringify(envelope));
    const first = await main(['--predictions', file, '--out', baseline]);
    expect(first.mode).toBe('score');
    expect(first.productionGateEligible).toBe(false);
    envelope.predictions[0].output.sentiment = 'POSITIVE';
    writeFileSync(file, JSON.stringify(envelope));
    const output = join(dir, 'comparison.json');
    await main(['--predictions', file, '--baseline', baseline, '--out', output]);
    expect(JSON.parse(readFileSync(output, 'utf8')).comparison.sentimentMacroF1).toBeLessThan(0);
    expect(global.fetch).not.toHaveBeenCalled();
    writeFileSync(file, JSON.stringify({ ...envelope, datasetHash: 'incorrect' }));
    await expect(main(['--predictions', file])).rejects.toThrow();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
