import { embeddingInput, PROFILE_ID, reviewHash, sourceIdentity } from '../identity';
const owner = { tenantId: '507f1f77bcf86cd799439011', appId: '507f1f77bcf86cd799439012', store: 'GooglePlay', externalAppId: 'test.app' };
const review = { name: 'Synthetic', comment: 'Login crashes.', date: new Date('2026-11-01'), rating: 1, sourceUrl: 'https://play.google.com' };

it('separates platform source identity from changing content and metadata', () => {
  const input = { ...review, sourceReviewId: 'platform-id' };
  expect(sourceIdentity(owner, input)).toBe(sourceIdentity(owner, { ...input, rating: 5, comment: 'Edited text.' }));
  expect(sourceIdentity(owner, input)).not.toBe(sourceIdentity({ ...owner, tenantId: '507f1f77bcf86cd799439099' }, input));
  expect(sourceIdentity(owner, input)).not.toBe(sourceIdentity({ ...owner, appId: '507f1f77bcf86cd799439099' }, input));
  expect(sourceIdentity(owner, input)).toBe(sourceIdentity({ ...owner, tenantId: owner.tenantId.toUpperCase(), appId: owner.appId.toUpperCase() }, input));
});
it('uses a conservative content-based fallback when platform IDs are absent', () => {
  expect(sourceIdentity(owner, review)).toBe(sourceIdentity(owner, { ...review, rating: 5 }));
  expect(sourceIdentity(owner, review)).not.toBe(sourceIdentity(owner, { ...review, comment: 'A different review.' }));
});
it('hashes exact normalized and redacted embedding input with a versioned profile', () => {
  const a = embeddingInput('  Cafe\u0301\r\nContact a@example.com  ');
  const b = embeddingInput('Café\nContact b@example.com');
  expect(a).toEqual(b);
  expect(a.text).toBe('Café\nContact [email]');
  expect(a.inputHash).toMatch(/^[a-f\d]{64}$/);
  expect(PROFILE_ID).toMatch(/^[a-f\d]{64}$/);
  expect(a.tokenBound).toBe(Buffer.byteLength(a.text) + 16);
  expect(reviewHash('a@example.com')).not.toBe(reviewHash('b@example.com'));
});
it.each(['', ' ', 'x'.repeat(8000), '😀'.repeat(2000)])('rejects empty/over-budget embedding input without truncating', text => {
  expect(() => embeddingInput(text)).toThrow('AI_INVALID_INPUT');
});
