import { reviewRetrievalSettings } from '../settings';

it('uses the calibrated pilot default and accepts backend overrides including rollback to zero', () => {
  expect(reviewRetrievalSettings({}).minScore).toBe(0.69);
  for (const raw of ['0', '0.5', '1', '1.0']) expect(reviewRetrievalSettings({ AI_SEARCH_MIN_SCORE: raw }).minScore).toBe(Number(raw));
});
it.each(['', ' ', '-0.1', '1.01', 'NaN', 'Infinity', '0.7extra'])('rejects a malformed cutoff instead of silently widening retrieval: %s', value => {
  expect(() => reviewRetrievalSettings({ AI_SEARCH_MIN_SCORE: value })).toThrow('AI_CONFIGURATION');
});
