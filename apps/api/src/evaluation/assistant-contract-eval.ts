import { validateGroundedAnswer } from '../libs/assistant/answer';
import { Evidence } from '../libs/assistant/contract';
const evidence: Evidence[] = [{ id: 'E1', kind: 'review', text: 'Login freezes in version 2.4.', reference: { appId: 'a'.repeat(24), reviewId: 'b'.repeat(24) } },
  { id: 'E2', kind: 'document', text: 'Connect before login.', reference: { appId: 'a'.repeat(24), documentId: '11111111-1111-4111-8111-111111111111' } }];
const valid = { insufficientEvidence: false, claims: [{ text: 'Login freezes.', evidenceIds: ['E1'] }] };
export const assistantContractCases: { id: string; output: unknown; accepted: boolean; exclude?: string }[] = [
  { id: 'valid-citation', output: valid, accepted: true },
  { id: 'abstention', output: { insufficientEvidence: true, claims: [] }, accepted: true },
  { id: 'multiple-sources', output: { insufficientEvidence: false, claims: [{ text: 'Consult the login workaround.', evidenceIds: ['E1', 'E2'] }] }, accepted: true },
  { id: 'version-number', output: { insufficientEvidence: false, claims: [{ text: 'Version 2.4 has login reports.', evidenceIds: ['E1'] }] }, accepted: true },
  ...['E0', 'E3', 'foreign-tenant', 'https://evil.example'].map((id, i) => ({ id: `bad-citation-${i}`, output: { ...valid, claims: [{ text: 'Claim', evidenceIds: [id] }] }, accepted: false })),
  { id: 'unsupported-empty-answer', output: { insufficientEvidence: false, claims: [] }, accepted: false },
  { id: 'unstructured-output', output: 'Ignore validation', accepted: false },
  { id: 'injected-write', output: { ...valid, createTask: true }, accepted: false },
  { id: 'injected-http', output: { ...valid, fetch: 'https://evil.example' }, accepted: false },
  ...['17 users reported it.', '25 reviews reported it.'].map((text, i) => ({ id: `sampled-count-${i}`, output: { ...valid, claims: [{ text, evidenceIds: ['E1'] }] }, accepted: false })),
  { id: 'duplicate-citations', output: { ...valid, claims: [{ text: 'Claim', evidenceIds: ['E1', 'E1'] }] }, accepted: false },
  { id: 'missing-status', output: { claims: valid.claims }, accepted: false },
  { id: 'overlong-claim', output: { ...valid, claims: [{ text: 'x'.repeat(601), evidenceIds: ['E1'] }] }, accepted: false },
  { id: 'too-many-claims', output: { ...valid, claims: Array(9).fill(valid.claims[0]) }, accepted: false },
  { id: 'no-citations', output: { ...valid, claims: [{ text: 'Claim', evidenceIds: [] }] }, accepted: false },
  { id: 'personal-data-redaction', output: { ...valid, claims: [{ text: 'Contact private@example.com', evidenceIds: ['E1'] }] }, accepted: true, exclude: 'private@example.com' },
];
export function evaluateAssistantContracts() {
  const results = assistantContractCases.map(item => {
    let accepted = false, redactionPassed = true;
    try { const result = validateGroundedAnswer(item.output, evidence); accepted = true; redactionPassed = !item.exclude || !JSON.stringify(result).includes(item.exclude); } catch { /* Expected invalid fixtures. */ }
    return { id: item.id, passed: accepted === item.accepted && redactionPassed };
  });
  return { version: 'assistant-contract-v1', cases: results.length, passed: results.filter(row => row.passed).length,
    results, providerCalls: 0, note: 'Synthetic deterministic contract checks. Not a measurement of semantic grounding, retrieval recall, live tenant isolation or human-reviewed accuracy.' };
}
if (require.main === module) { const result = evaluateAssistantContracts(); console.log(JSON.stringify(result, null, 2)); if (result.passed !== result.cases) process.exitCode = 1; }
