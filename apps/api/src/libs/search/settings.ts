import { PROFILE_ID } from '../ingestion/identity';
import { REVIEW_VECTOR_INDEX } from './vector-index';
import { AIError } from '../ai/errors';

// Shared with the offline evaluator so reports identify the actual defaults.
// Bump revision when canonical filtering/ranking behavior changes.
export const REVIEW_RETRIEVAL_SETTINGS = Object.freeze({
  mode: 'semantic' as const, profileId: PROFILE_ID, index: REVIEW_VECTOR_INDEX,
  finalLimit: 6 as const, evidenceLimit: 30, numCandidates: 100, minScore: 0.69, revision: 'canonical-min-score-v2',
});

// Atlas cosine vectorSearchScore is (1 + cosine) / 2, not a confidence
// probability. This pilot default is calibrated only on our synthetic fixture.
// The backend owns this policy; never accept a cutoff from request/model input.
export function reviewRetrievalSettings(env: Record<string, string | undefined> = process.env) {
  const raw = env.AI_SEARCH_MIN_SCORE;
  if (raw === undefined) return { ...REVIEW_RETRIEVAL_SETTINGS };
  if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(raw)) throw new AIError('AI_CONFIGURATION');
  return { ...REVIEW_RETRIEVAL_SETTINGS, minScore: Number(raw) };
}
