import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { classificationDataset, DATASET_VERSION } from './dataset';
import { datasetHash, scorePredictions, Prediction } from './score';
import { CLASSIFICATION_PROMPT_VERSION, CLASSIFICATION_SCHEMA_VERSION } from '../libs/ai/versions';

const PredictionFile = z.strictObject({
  datasetHash: z.literal(datasetHash), promptVersion: z.literal(CLASSIFICATION_PROMPT_VERSION),
  schemaVersion: z.literal(CLASSIFICATION_SCHEMA_VERSION), model: z.string().min(1).max(80),
  predictions: z.array(z.strictObject({ caseId: z.string(), output: z.unknown().optional(), errorCode: z.string().optional() })).max(70),
});

export function parseArgs(args: string[]) {
  const values: Record<string, string> = {};
  const options = ['--predictions', '--out', '--baseline', '--max-cases', '--reserved-token-budget', '--predictions-out'];
  let live = false;
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    if (name === '--live' && !live) live = true;
    else if (options.includes(name) && !values[name] && args[i + 1] && !args[i + 1].startsWith('--')) values[name] = args[++i];
    else throw new Error('Invalid evaluation arguments');
  }
  if ((live && values['--predictions']) || (!live && ['--max-cases', '--reserved-token-budget', '--predictions-out'].some(k => values[k]))) {
    throw new Error('Invalid evaluation mode');
  }
  return { live, values };
}

// Additional guard beyond the classifier's monthly quotas. The live command uses
// only synthetic data and an explicitly named evaluation database, never reviews.
export function liveSettings(values: Record<string, string>, env = process.env) {
  const count = Number(values['--max-cases']);
  const budget = Number(values['--reserved-token-budget']);
  const uri = env.AI_EVAL_DB_URI;
  if (env.AI_EVAL_ENABLED !== 'true' || !Number.isInteger(count) || count < 1 || count > 70 ||
      !Number.isSafeInteger(budget) || budget < count * 2 * 20096 || !uri ||
      !['mongodb:', 'mongodb+srv:'].includes(new URL(uri).protocol) || new URL(uri).pathname !== '/appreviewquest_evaluation' ||
      !env.AI_EVAL_ACTOR_UID) throw new Error('Live evaluation requires explicit enablement, isolated DB, actor, and reservation budget');
  return { count, uri, actorUid: env.AI_EVAL_ACTOR_UID, budget };
}

export async function main(args = process.argv.slice(2)) {
  const { live, values } = parseArgs(args);
  let mode: 'harness-smoke' | 'score' | 'live' = 'harness-smoke';
  let model = 'none-oracle-fixture';
  let predictions: Prediction[];
  let cases = classificationDataset;
  let reservedTokenBudget: number | undefined;
  if (live) {
    const settings = liveSettings(values);
    reservedTokenBudget = settings.budget;
    cases = cases.slice(0, settings.count);
    process.env.AI_TRACE_ENVIRONMENT = 'development';
    const { classificationConfig } = await import('../libs/ai/config');
    model = classificationConfig(settings.actorUid).model; // Fail before DB access if policy is invalid.
    const { connectDB } = await import('../libs/utilities/db');
    const mongoose = (await import('mongoose')).default;
    const { classifyReviews } = await import('../libs/services/classify');
    predictions = [];
    try {
      await connectDB(settings.uri);
      for (const item of cases) {
        try {
          const output = await classifyReviews([{ id: item.reviewId, text: item.text }], {
            tenantId: 'eeeeeeeeeeeeeeeeeeeeeeee', actorUid: settings.actorUid, appIds: ['dddddddddddddddddddddddd'],
            deadlineAt: Date.now() + 60000,
          });
          predictions.push({ caseId: item.caseId, output: output[0] });
        } catch (error) {
          const { safeAIError } = await import('../libs/ai/errors');
          predictions.push({ caseId: item.caseId, errorCode: safeAIError(error) });
        }
      }
    } finally { await mongoose.disconnect(); }
    mode = 'live';
  } else if (values['--predictions']) {
    const file = PredictionFile.parse(JSON.parse(readFileSync(values['--predictions'], 'utf8')));
    predictions = file.predictions;
    model = file.model;
    mode = 'score';
  } else {
    // An oracle fixture tests scoring plumbing. It is never evidence of model quality.
    predictions = cases.map(c => ({ caseId: c.caseId, output: { id: c.reviewId, ...c.expected, summary: 'Synthetic harness fixture.' } }));
  }
  const scores = scorePredictions(cases, predictions);
  const report = { ...scores, mode, model, datasetVersion: DATASET_VERSION, caseIds: cases.map(c => c.caseId),
    createdAt: new Date().toISOString(), reservedTokenBudget,
    targetsMet: mode === 'harness-smoke' ? null : scores.targetsMet,
    notice: mode === 'harness-smoke' ? 'NO MODEL WAS CALLED. Scores exercise an oracle fixture, not model quality.' :
      'Seed labels await human review. This is not a production quality approval.',
  };
  if (values['--baseline']) {
    const baseline = JSON.parse(readFileSync(values['--baseline'], 'utf8'));
    if (mode === 'harness-smoke' || baseline.mode === 'harness-smoke' || baseline.datasetHash !== datasetHash ||
        JSON.stringify(baseline.caseIds) !== JSON.stringify(report.caseIds)) throw new Error('Baseline must use identical cases and a non-smoke mode');
    const delta = { sentimentMacroF1: report.metrics.sentiment.macroF1 - baseline.metrics.sentiment.macroF1,
      categoryMacroF1: report.metrics.category.macroF1 - baseline.metrics.category.macroF1,
      priorityAccuracy: report.metrics.priority.accuracy - baseline.metrics.priority.accuracy };
    Object.assign(report, { comparison: delta });
  }
  if (values['--out']) writeFileSync(values['--out'], JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  if (values['--predictions-out']) writeFileSync(values['--predictions-out'], JSON.stringify({ datasetHash,
    promptVersion: CLASSIFICATION_PROMPT_VERSION, schemaVersion: CLASSIFICATION_SCHEMA_VERSION, model, predictions }, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  // A complete, scored regression may be gated in CI. An unreviewed seed still
  // cannot approve production, regardless of this exit status.
  if (mode === 'score' && !scores.targetsMet) process.exitCode = 1;
  return report;
}

if (require.main === module) main().catch(() => {
  console.error('Evaluation failed. Check arguments, file schema, and evaluation-only configuration. No raw errors are printed.');
  process.exitCode = 1;
});
