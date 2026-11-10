const mockPlay = jest.fn(), mockApple = jest.fn(), mockHttp = jest.fn();
jest.mock('google-play-scraper', () => ({ __esModule: true, default: { reviews: mockPlay, sort: { NEWEST: 'newest' } } }));
jest.mock('app-store-scraper', () => ({ __esModule: true, default: { reviews: mockApple, sort: { RECENT: 'recent' } } }));
jest.mock('axios', () => ({ __esModule: true, default: { get: mockHttp } }));
const { collectReviews } = require('../collect');
const source = { id: 'source-id', userName: 'Synthetic', text: 'Crash after login.', date: '2026-01-01', score: 1, version: '2.4' };
beforeEach(() => { mockPlay.mockReset(); mockApple.mockReset(); mockHttp.mockReset(); });
it('retains stable source IDs/version and old reviews instead of applying a one-day cutoff', async () => {
  mockPlay.mockResolvedValue({ data: [source], nextPaginationToken: 'next-page' });
  const result = await collectReviews('GooglePlay', 'example.app');
  expect(result.reviews[0]).toMatchObject({ sourceReviewId: source.id, appVersion: '2.4', comment: source.text, date: new Date('2026-01-01') });
  expect(result.reviews[0].sourceUrl).toContain('reviewId=source-id');
  expect(result.hasMore).toBe(true);
  expect(mockPlay).toHaveBeenCalledWith(expect.objectContaining({ num: 150, paginate: true, requestOptions: expect.any(Object) }));
});
it('makes bounded page requests and carries opaque continuation tokens', async () => {
  mockPlay.mockResolvedValueOnce({ data: [source], nextPaginationToken: 'cursor-1' }).mockResolvedValueOnce({ data: [], nextPaginationToken: null });
  const result = await collectReviews('GooglePlay', 'example.app', undefined, 2);
  expect(mockPlay).toHaveBeenCalledTimes(2);
  expect(mockPlay.mock.calls[1][0].nextPaginationToken).toBe('cursor-1');
  expect(result.pages).toBe(2);
  expect(result.hasMore).toBe(false);
});
it('reports invalid dates/ratings as skipped rather than inventing dates', async () => {
  mockPlay.mockResolvedValue({ data: [{ ...source, date: undefined }, { ...source, score: 8 }] });
  expect(await collectReviews('GooglePlay', 'example.app')).toMatchObject({ reviews: [], received: 2, skipped: 2 });
});
it('preserves Apple review IDs and trusted source links while bounding RSS pagination', async () => {
  mockApple.mockResolvedValue([{ ...source, date: undefined, updated: '2026-01-01', url: 'https://itunes.apple.com/review?id=source-id' }]);
  const result = await collectReviews('AppleStore', '123456');
  expect(result.reviews[0].sourceUrl).toBe('https://itunes.apple.com/review?id=source-id');
  expect(result.nextCursor).toBe('2');
});
it('marks Chrome DOM coverage as incomplete even when no selectors match', async () => {
  mockHttp.mockResolvedValue({ data: '<html>Unrecognized page</html>' });
  expect(await collectReviews('ChromeExt', 'a'.repeat(32))).toMatchObject({ reviews: [], hasMore: true });
  expect(mockHttp).toHaveBeenCalledWith(expect.stringContaining('chrome.google.com'), expect.objectContaining({ maxRedirects: 0, timeout: 10000 }));
});
it.each([['GooglePlay', 'bad\"app'], ['AppleStore', '../other'], ['ChromeExt', 'https://evil.test'], ['Other', 'example.app']])('rejects malformed source coordinates before HTTP: %s', async (store, id) => {
  await expect(collectReviews(store, id)).rejects.toThrow();
  expect(mockPlay).not.toHaveBeenCalled(); expect(mockApple).not.toHaveBeenCalled(); expect(mockHttp).not.toHaveBeenCalled();
});
export {};
