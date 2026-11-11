import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { predictionTemplate, scoreRetrievalPredictions } from './retrieval-score';
import { retrievalDataset } from './retrieval-dataset';

function readPredictions(path: string) {
  if (statSync(path).size > 1048576) throw new Error('PREDICTIONS_TOO_LARGE');
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}
export async function main(args = process.argv.slice(2)) {
  const options: Record<string, string> = {};
  let template = false;
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--template' && !template) template = true;
    else if (['--predictions', '--baseline', '--out'].includes(key) && !options[key] && args[i + 1] && !args[i + 1].startsWith('--')) {
      options[key] = args[++i];
    } else throw new Error('INVALID_ARGUMENTS');
  }
  if ((template && (options['--predictions'] || options['--baseline'])) || (options['--baseline'] && !options['--predictions'])) {
    throw new Error('INVALID_MODE');
  }
  let report: unknown;
  if (template) report = predictionTemplate();
  else {
    const smoke = !options['--predictions'];
    const input = smoke ? { ...predictionTemplate(), predictions: retrievalDataset.map(c => ({ caseId: c.caseId,
      reviewIds: c.relevantReviewIds, ...(c.expectedError ? { errorCode: c.expectedError } : {}) })) } : readPredictions(options['--predictions']);
    const scores = scoreRetrievalPredictions(input);
    let comparison: unknown;
    if (options['--baseline']) {
      // Recompute both from raw rankings; never trust caller-supplied scores.
      const baseline = scoreRetrievalPredictions(readPredictions(options['--baseline']));
      comparison = { baselineSettingsHash: baseline.settingsHash, settingsChanged: baseline.settingsHash !== scores.settingsHash,
        delta: { recallAt6: scores.metrics.recallAt6 - baseline.metrics.recallAt6,
          precisionAt6: scores.metrics.precisionAt6 - baseline.metrics.precisionAt6,
          mrrAt6: scores.metrics.mrrAt6 - baseline.metrics.mrrAt6,
          scopeViolations: scores.metrics.scopeViolations - baseline.metrics.scopeViolations } };
    }
    report = { ...scores, mode: smoke ? 'harness-smoke' : 'offline-score', createdAt: new Date().toISOString(),
      diagnosticTargetsMet: smoke ? null : scores.diagnosticTargetsMet,
      provenance: smoke ? 'oracle-fixture' : 'unverified-import',
      notice: smoke ? 'NO SEARCH OR MODEL WAS CALLED. Oracle rankings exercise scoring only; these are not retrieval-quality results.' :
        'Imported rankings and settings are caller-supplied, not independently verified. Seed labels await human review; no production approval.',
      ...(comparison ? { comparison } : {}) };
  }
  const json = JSON.stringify(report, null, 2);
  if (options['--out']) writeFileSync(options['--out'], json + '\n', { flag: 'wx', mode: 0o600 });
  console.log(json);
  return report;
}

if (require.main === module) main().catch(() => {
  console.error('Retrieval evaluation failed. Check arguments, dataset/settings hashes, rankings, and output path. No raw input or errors are printed.');
  process.exitCode = 1;
});
