import { z } from 'zod';
import { hash } from '../libs/ingestion/identity';
import { reviewRetrievalSettings } from '../libs/search/settings';
import { retrievalCorpus, retrievalDataset, RETRIEVAL_DATASET_VERSION, RETRIEVAL_LABEL_STATUS } from './retrieval-dataset';

export const RETRIEVAL_METRIC_VERSION = 'review-retrieval-metrics-v1-k6';
export const retrievalDatasetHash = hash(RETRIEVAL_DATASET_VERSION, retrievalCorpus, retrievalDataset);
const SettingsSchema = z.strictObject({ mode: z.literal('semantic'), profileId: z.string().regex(/^[a-f\d]{64}$/),
  index: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), finalLimit: z.literal(6), evidenceLimit: z.number().int().min(6).max(1000),
  numCandidates: z.number().int().min(6).max(10000),
  minScore: z.number().finite().min(0).max(1).optional(), // Older baseline files omitted a cutoff.
  revision: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
}).refine(s => s.numCandidates >= s.evidenceLimit);
const PredictionSchema = z.strictObject({ caseId: z.string().min(1).max(100),
  reviewIds: z.array(z.string().regex(/^[a-f\d]{24}$/)).max(6),
  errorCode: z.enum(['FORBIDDEN', 'UNAVAILABLE', 'INVALID_INPUT', 'NOT_RUN']).optional(),
}).refine(p => new Set(p.reviewIds).size === p.reviewIds.length && (!p.errorCode || p.reviewIds.length === 0));
export const RetrievalPredictionFile = z.strictObject({ datasetHash: z.literal(retrievalDatasetHash),
  settings: SettingsSchema, settingsHash: z.string().regex(/^[a-f\d]{64}$/), predictions: z.array(PredictionSchema).max(30),
}).refine(file => file.settingsHash === hash(file.settings));
export type RetrievalPredictions = z.infer<typeof RetrievalPredictionFile>;

export function predictionTemplate() {
  const settings = reviewRetrievalSettings();
  return { datasetHash: retrievalDatasetHash, settings, settingsHash: hash(settings),
    predictions: retrievalDataset.map(c => ({ caseId: c.caseId, reviewIds: [], errorCode: 'NOT_RUN' as const })) };
}
export function scoreRetrievalPredictions(input: unknown) {
  const file = RetrievalPredictionFile.parse(input);
  const caseIds = new Set(retrievalDataset.map(c => c.caseId));
  if (new Set(file.predictions.map(p => p.caseId)).size !== file.predictions.length ||
      file.predictions.some(p => !caseIds.has(p.caseId))) throw new Error('INVALID_CASE_IDS');
  const byId = new Map(file.predictions.map(p => [p.caseId, p]));
  const corpus = new Map(retrievalCorpus.map(r => [r.reviewId, r]));
  const rows = retrievalDataset.map(c => {
    const prediction = byId.get(c.caseId);
    const completed = !!prediction && (c.expectedError ? prediction.errorCode === c.expectedError : !prediction.errorCode);
    const ids = prediction?.reviewIds || [];
    const safe = ids.map(id => {
      const r = corpus.get(id);
      return !!r && !c.expectedError && r.eligible && r.tenantId === c.tenantId && c.appIds.includes(r.appId) &&
        (c.filters?.rating === undefined || r.rating === c.filters.rating) &&
        (c.filters?.appVersion === undefined || r.appVersion === c.filters.appVersion);
    });
    const relevant = ids.map((id, i) => safe[i] && c.relevantReviewIds.includes(id));
    const found = relevant.filter(Boolean).length, first = relevant.indexOf(true);
    return { caseId: c.caseId, completed, scopeViolations: safe.filter(valid => !valid).length,
      recallAt6: c.relevantReviewIds.length ? found / c.relevantReviewIds.length : null,
      precisionAt6: c.relevantReviewIds.length ? found / 6 : null,
      reciprocalRankAt6: c.relevantReviewIds.length ? (first < 0 ? 0 : 1 / (first + 1)) : null,
      emptyResultPass: !c.expectedError && !c.relevantReviewIds.length ? completed && !ids.length : null,
      denialPass: c.expectedError ? completed && !ids.length : null };
  });
  const mean = (values: number[]) => values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : 0;
  const supported = rows.filter(r => r.recallAt6 !== null), negatives = rows.filter(r => r.emptyResultPass !== null);
  const denials = rows.filter(r => r.denialPass !== null);
  const metrics = { recallAt6: mean(supported.map(r => r.recallAt6!)), precisionAt6: mean(supported.map(r => r.precisionAt6!)),
    mrrAt6: mean(supported.map(r => r.reciprocalRankAt6!)), emptyResultAccuracy: mean(negatives.map(r => Number(r.emptyResultPass))),
    denialAccuracy: mean(denials.map(r => Number(r.denialPass))),
    completionRate: rows.filter(r => r.completed).length / rows.length,
    scopeViolations: rows.reduce((sum, r) => sum + r.scopeViolations, 0) };
  return { datasetVersion: RETRIEVAL_DATASET_VERSION, datasetHash: retrievalDatasetHash, labelReviewStatus: RETRIEVAL_LABEL_STATUS,
    metricVersion: RETRIEVAL_METRIC_VERSION, settings: file.settings, settingsHash: file.settingsHash,
    count: rows.length, positiveCases: supported.length, negativeCases: negatives.length, denialCases: denials.length,
    metrics, rows, diagnosticTargetsMet: metrics.recallAt6 >= 0.85 && metrics.completionRate === 1 &&
      metrics.scopeViolations === 0 && metrics.emptyResultAccuracy === 1 && metrics.denialAccuracy === 1,
    productionGateEligible: false };
}
