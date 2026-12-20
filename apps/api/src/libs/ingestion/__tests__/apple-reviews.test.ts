const mockGet = jest.fn();
jest.mock('axios', () => ({ __esModule: true, default: { get: mockGet } }));
const { collectAppleReviews } = require('../apple-reviews');
const entry = { id: { label: 'review-id' }, author: { name: { label: 'Synthetic' } }, content: { label: 'A review' }, 'im:rating': { label: '4' }, 'im:version': { label: '2.4' }, updated: { label: '2026-01-01T00:00:00Z' }, link: { attributes: { href: 'https://itunes.apple.com/review?id=1' } } };
beforeEach(() => mockGet.mockReset());
it('normalizes the original RSS fields and retains bounded, fixed-host retrieval', async () => {
 mockGet.mockResolvedValue({ data: { feed: { entry: [entry] } } });
 expect(await collectAppleReviews('123', 2)).toEqual([{ id: 'review-id', userName: 'Synthetic', text: 'A review', score: 4, version: '2.4', updated: '2026-01-01T00:00:00Z', url: 'https://itunes.apple.com/review?id=1' }]);
 expect(mockGet).toHaveBeenCalledWith('https://itunes.apple.com/us/rss/customerreviews/page=2/id=123/sortby=mostrecent/json', expect.objectContaining({ timeout: 10000, maxContentLength: 2000000, maxRedirects: 0 }));
});
it('handles a singleton entry and an empty feed', async () => { mockGet.mockResolvedValueOnce({ data: { feed: { entry } } }).mockResolvedValueOnce({ data: { feed: {} } }); expect(await collectAppleReviews('123', 1)).toHaveLength(1); expect(await collectAppleReviews('123', 2)).toEqual([]); });
it('rejects malformed feeds instead of silently reporting success', async () => { mockGet.mockResolvedValue({ data: {} }); await expect(collectAppleReviews('123', 1)).rejects.toThrow('APPLE_FEED'); });
it.each([['https://evil.example', 1], ['123', 11], ['123', 0]])('rejects invalid coordinates before HTTP', async (id, page) => { await expect(collectAppleReviews(String(id), Number(page))).rejects.toThrow(); expect(mockGet).not.toHaveBeenCalled(); });

export {};
