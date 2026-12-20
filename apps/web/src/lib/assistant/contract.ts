import { record, appIdPattern, documentIdPattern } from '../documents/contract';
export type Evidence = { id: string; kind: 'review' | 'document'; text: string;
  reference: { appId: string; reviewId?: string; documentId?: string; filename?: string; heading?: string; page?: number; chunkOrdinal?: number } };
export type AssistantRun = { runId: string; status: string; error?: string; result?: {
  insufficientEvidence: boolean; claims: { text: string; evidenceIds: string[] }[]; evidence: Evidence[];
  statistics: { total: number; dateFrom: string; dateTo: string; corpus: string }; limitation: string } };
export function parseAssistantRun(raw: unknown, apps?: string[]): AssistantRun | null {
  if (!record(raw) || typeof raw.runId !== 'string' || !/^[a-f0-9]{64}$/.test(raw.runId) ||
      !['queued', 'running', 'completed', 'failed', 'revoked', 'expired', 'sources_changed'].includes(raw.status)) return null;
  const base = { runId: raw.runId, status: raw.status };
  if (raw.status !== 'completed') return { ...base, ...(raw.error ? { error: 'This run could not complete. Its evidence may have changed or processing failed.' } : {}) };
  const result = raw.result;
  if (!record(result) || typeof result.insufficientEvidence !== 'boolean' || !Array.isArray(result.evidence) || result.evidence.length > 10 ||
      !Array.isArray(result.claims) || result.claims.length > 8 || !record(result.statistics) || !Number.isSafeInteger(result.statistics.total) || result.statistics.total < 0 ||
      ![result.statistics.dateFrom, result.statistics.dateTo].every(value => typeof value === 'string' && Number.isFinite(Date.parse(value)))) return null;
  const evidence: Evidence[] = [];
  for (const item of result.evidence) {
    if (!record(item) || !/^E\d{1,2}$/.test(item.id) || !['review', 'document'].includes(item.kind) || typeof item.text !== 'string' || item.text.length > 2000 ||
        !record(item.reference) || !appIdPattern.test(item.reference.appId) || (apps && !apps.includes(item.reference.appId))) return null;
    const ref = item.reference;
    if (item.kind === 'review' && !appIdPattern.test(ref.reviewId)) return null;
    if (item.kind === 'document' && (!documentIdPattern.test(ref.documentId) || typeof ref.filename !== 'string' || ref.filename.length > 180)) return null;
    evidence.push({ id: item.id, kind: item.kind, text: item.text, reference: { appId: ref.appId,
      ...(item.kind === 'review' ? { reviewId: ref.reviewId } : { documentId: ref.documentId, filename: ref.filename,
        ...(typeof ref.heading === 'string' && ref.heading.length <= 300 ? { heading: ref.heading } : {}),
        ...(Number.isInteger(ref.page) && ref.page > 0 ? { page: ref.page } : {}),
        ...(Number.isInteger(ref.chunkOrdinal) && ref.chunkOrdinal >= 0 ? { chunkOrdinal: ref.chunkOrdinal } : {}) }) } });
  }
  const ids = new Set(evidence.map(item => item.id)); if (ids.size !== evidence.length) return null;
  const claims: { text: string; evidenceIds: string[] }[] = [];
  for (const claim of result.claims) {
    if (!record(claim) || typeof claim.text !== 'string' || claim.text.length > 600 || !Array.isArray(claim.evidenceIds) ||
        !claim.evidenceIds.length || claim.evidenceIds.length > 5 || claim.evidenceIds.some(id => !ids.has(id))) return null;
    claims.push({ text: claim.text, evidenceIds: claim.evidenceIds });
  }
  return { ...base, result: { insufficientEvidence: result.insufficientEvidence, claims, evidence,
    statistics: { total: result.statistics.total, dateFrom: result.statistics.dateFrom, dateTo: result.statistics.dateTo,
      corpus: 'Counts cover currently stored reviews matching the selected filters.' },
    limitation: 'Retrieved evidence is a sample. Review counts come from the database; documentation is not restricted to the review date window.' } };
}
