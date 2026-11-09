import { createHash } from 'node:crypto';
import { ClassificationSchema } from '../libs/ai/classification-schema';
import { classificationDataset, DATASET_VERSION, LABEL_REVIEW_STATUS } from './dataset';
import { CLASSIFICATION_PROMPT_VERSION, CLASSIFICATION_SCHEMA_VERSION } from '../libs/ai/versions';

export const datasetHash = createHash('sha256').update(JSON.stringify(classificationDataset)).digest('hex');
export type Prediction = { caseId: string; output?: unknown; errorCode?: string };
export type EvaluationCase = typeof classificationDataset[number];
const labels = {
  sentiment: ['POSITIVE', 'NEUTRAL', 'NEGATIVE'],
  category: ['BUG', 'FEATURE_REQUEST', 'UI', 'PERFORMANCE', 'PRICING', 'ONBOARDING', 'OTHER'],
  priority: ['LOW', 'MEDIUM', 'HIGH'],
} as const;

export function scorePredictions(cases: EvaluationCase[], predictions: Prediction[]) {
  const ids = new Set(cases.map(c => c.caseId));
  if (new Set(predictions.map(p => p.caseId)).size !== predictions.length || predictions.some(p => !ids.has(p.caseId))) {
    throw new Error('Predictions contain duplicate or unknown case IDs');
  }
  const byId = new Map(predictions.map(p => [p.caseId, p]));
  const rows = cases.map(c => {
    const parsed = ClassificationSchema.safeParse(byId.get(c.caseId)?.output);
    const output = parsed.success && parsed.data.id === c.reviewId ? parsed.data : undefined;
    return { expected: c.expected, output, caseId: c.caseId };
  });
  const valid = rows.filter(r => !!r.output).length;
  const divide = (a: number, b: number) => b ? a / b : 0;
  const metrics = Object.fromEntries(Object.entries(labels).map(([field, names]) => {
    const key = field as keyof typeof labels;
    const perLabel: Record<string, { precision: number; recall: number; f1: number; support: number }> = Object.fromEntries(names.map(label => {
      const tp = rows.filter(r => r.expected[key] === label && r.output?.[key] === label).length;
      const fp = rows.filter(r => r.expected[key] !== label && r.output?.[key] === label).length;
      const fn = rows.filter(r => r.expected[key] === label && r.output?.[key] !== label).length;
      return [label, { precision: divide(tp, tp + fp), recall: divide(tp, tp + fn), f1: divide(2 * tp, 2 * tp + fp + fn), support: tp + fn }];
    }));
    const supported = Object.values(perLabel).filter(x => x.support > 0);
    return [field, { accuracy: divide(rows.filter(r => r.output?.[key] === r.expected[key]).length, cases.length),
      macroF1: divide(supported.reduce((sum, x) => sum + x.f1, 0), supported.length), perLabel }];
  })) as Record<keyof typeof labels, { accuracy: number; macroF1: number; perLabel: Record<string, { precision: number; recall: number; f1: number; support: number }> }>;
  const validity = divide(valid, cases.length);
  return { datasetVersion: DATASET_VERSION, datasetHash, labelReviewStatus: LABEL_REVIEW_STATUS,
    promptVersion: CLASSIFICATION_PROMPT_VERSION, schemaVersion: CLASSIFICATION_SCHEMA_VERSION,
    count: cases.length, valid, schemaAndIdValidity: validity, metrics,
    failedCaseIds: rows.filter(r => !r.output || Object.keys(labels).some(k => r.output![k] !== r.expected[k])).map(r => r.caseId),
    targetsMet: cases.length === classificationDataset.length && validity === 1 && metrics.sentiment.macroF1 >= 0.9 &&
      metrics.category.macroF1 >= 0.8 && metrics.priority.accuracy >= 0.8,
    productionGateEligible: false, // Seed labels require independent review, even when targets pass.
  };
}
