const mockPlay = jest.fn(), mockApple = jest.fn(), mockHttp = jest.fn();
jest.mock('google-play-scraper', () => ({ __esModule: true, default: { reviews: mockPlay, sort: { NEWEST: 'newest' } } }));
jest.mock('../apple-reviews', () => ({ collectAppleReviews: mockApple }));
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
const extension = 'a'.repeat(32);
const canonical = 'https://chromewebstore.google.com/detail/sample/' + extension + '/reviews';
const html = '<section class="T7rvce"><h3><span>Example</span> <div role="img" aria-label="4 out of 5 stars"></div> <span>Dec 23, 2026</span></h3><p>Works!</p></section>';
it('resolves an ID-only Chrome listing once and reads the current English review markup', async () => {
  mockHttp.mockResolvedValueOnce({ status: 301, headers: { location: canonical } }).mockResolvedValueOnce({ status: 200, data: html });
  const page = await collectReviews('ChromeExt', extension);
  expect(page).toMatchObject({ received: 1, skipped: 0, hasMore: true,
    reviews: [{ name: 'Example', rating: 4, date: new Date('2026-12-23'), comment: 'Works!' }] });
  expect(mockHttp.mock.calls[0][0]).toBe('https://chromewebstore.google.com/detail/' + extension + '/reviews?hl=en');
  expect(mockHttp).toHaveBeenLastCalledWith(canonical + '?hl=en', expect.objectContaining({ maxRedirects: 0, timeout: 10000 }));
});
it.each([canonical.replace('https:', 'http:'), canonical.replace('google.com', 'google.com.example.org'),
  canonical.replace(extension, 'b'.repeat(32)), canonical + '/other', undefined])('refuses untrusted Chrome redirects %s', async location => {
  mockHttp.mockResolvedValue({ status: 302, headers: { location } });
  await expect(collectReviews('ChromeExt', extension)).rejects.toMatchObject({ reason: 'CHROME_REDIRECT' });
  expect(mockHttp).toHaveBeenCalledTimes(1);
});
it('bounds redirects and distinguishes confirmed empty Chrome pages', async () => {
  mockHttp.mockResolvedValue({ status: 301, headers: { location: canonical } });
  await expect(collectReviews('ChromeExt', extension)).rejects.toMatchObject({ reason: 'CHROME_REDIRECT' });
  expect(mockHttp).toHaveBeenCalledTimes(2);
  mockHttp.mockResolvedValue({ status: 200, data: '<main><p>No reviews yet</p></main>' });
  expect(await collectReviews('ChromeExt', extension)).toMatchObject({ reviews: [], hasMore: true });
});
it.each([[429, '', 'CHROME_HTTP'], [200, 'Unexpected page', 'CHROME_LAYOUT'],
  [200, html.replace('Dec 23, 2026', 'yesterday'), 'CHROME_INVALID_ROWS']])('reports Chrome failure %s %s', async (status, data, reason) => {
  mockHttp.mockResolvedValue({ status, data });
  await expect(collectReviews('ChromeExt', extension)).rejects.toMatchObject({ reason, httpStatus: status });
});
it('redacts request errors', async () => {
  mockHttp.mockRejectedValue({ code: 'ETIMEDOUT', message: 'private' });
  await expect(collectReviews('ChromeExt', extension)).rejects.toMatchObject({ reason: 'CHROME_TIMEOUT', message: 'COLLECTION_FAILED' });
});
it.each([['GooglePlay', 'bad\"app'], ['AppleStore', '../other'], ['ChromeExt', 'https://evil.test'], ['Other', 'example.app']])('rejects malformed source coordinates before HTTP: %s', async (store, id) => {
  await expect(collectReviews(store, id)).rejects.toThrow();
  expect(mockPlay).not.toHaveBeenCalled(); expect(mockApple).not.toHaveBeenCalled(); expect(mockHttp).not.toHaveBeenCalled();
});
export {};
