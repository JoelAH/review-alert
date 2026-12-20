import { AssistantRequest, Evidence } from './contract';
import { authorizeAssistant } from './access';
import { reviewStatistics } from './statistics';
import { gatherAssistantEvidence } from './retrieval';
import { answerFromEvidence } from './answer';

export async function investigateFeedback(actorUid: string, request: AssistantRequest, deadlineAt: number,
  registerEvidence?: (evidence: Evidence[]) => Promise<void>) {
  await authorizeAssistant(actorUid, request.appIds);
  const statistics = await reviewStatistics(actorUid, request);
  if (request.mode === 'statistics') return { statistics, insufficientEvidence: false, claims: [], evidence: [],
    limitation: 'Exact counts cover stored reviews under the displayed filters, not all platform reviews.' };
  const normalized = { ...request, filters: { ...request.filters, dateFrom: statistics.dateFrom, dateTo: statistics.dateTo } };
  const retrieval = await gatherAssistantEvidence(actorUid, normalized, deadlineAt);
  if (registerEvidence) await registerEvidence(retrieval.evidence);
  const answer = await answerFromEvidence(actorUid, normalized, retrieval.evidence, deadlineAt);
  if (!await retrieval.revalidate()) throw new Error('EVIDENCE_CHANGED_DURING_ANSWER');
  await authorizeAssistant(actorUid, request.appIds);
  return { statistics, ...answer, evidence: retrieval.evidence,
    limitation: 'Semantic results are a sample, not an exact count. Document retrieval is not restricted by review-date filters. Claims require human judgment; valid citation IDs alone do not prove support.' };
}
