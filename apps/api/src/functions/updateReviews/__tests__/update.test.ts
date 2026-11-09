const mockUser = jest.fn();
const mockScrape = jest.fn();
const mockAnalyze = jest.fn();
const mockReview = jest.fn();
jest.mock('@libs/models/user', () => ({ UserModel: { findOne: mockUser } }));
jest.mock('@libs/models/review', () => ({ ReviewModel: mockReview }));
jest.mock('@libs/services/review-analysis', () => ({ analyzeReviews: mockAnalyze }));
jest.mock('google-play-scraper', () => ({ __esModule: true, default: { reviews: mockScrape, sort: { NEWEST: 'newest' } } }));
jest.mock('app-store-scraper', () => ({ __esModule: true, default: { reviews: jest.fn() } }));
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
const { update } = require('../update');
const { Types } = require('mongoose');
const appId = '507f1f77bcf86cd799439012';
const ownerId = '507f1f77bcf86cd799439011';

beforeEach(() => {
  mockUser.mockReset().mockResolvedValue({ _id: new Types.ObjectId(ownerId), uid: 'firebase-owner', apps: [{ _id: new Types.ObjectId(appId), store: 'GooglePlay', appId: 'example.app' }] });
  mockScrape.mockReset().mockResolvedValue({ data: [] });
  mockAnalyze.mockReset().mockResolvedValue([]);
  mockReview.mockReset();
});

it('checks all requested apps before starting collection and never borrows another owner', async () => {
  await expect(update([appId, '507f1f77bcf86cd799439099'], 'firebase-owner')).rejects.toMatchObject({ statusCode: 403 });
  expect(mockUser).toHaveBeenCalledWith({ uid: 'firebase-owner' });
  expect(mockScrape).not.toHaveBeenCalled();
  expect(mockAnalyze).not.toHaveBeenCalled();
});

it('handles an empty store response and derives analysis context from the owner record', async () => {
  await expect(update([appId], 'firebase-owner')).resolves.toEqual({ processed: [appId] });
  expect(mockAnalyze).toHaveBeenCalledWith([], { tenantId: ownerId, actorUid: 'firebase-owner', appIds: [appId], deadlineAt: undefined });
  expect(mockReview).not.toHaveBeenCalled();
});

it.each([{ ids: [] }, { ids: ['invalid'] }, { ids: [appId, appId] }, { ids: Array(11).fill(appId) }])('rejects malformed/duplicate/unbounded IDs: %#', async ({ ids }) => {
  await expect(update(ids, 'firebase-owner')).rejects.toMatchObject({ statusCode: 400 });
  expect(mockUser).not.toHaveBeenCalled();
});
export {};
