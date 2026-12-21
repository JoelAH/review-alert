const mockUser = jest.fn();
const mockIngest = jest.fn();
const mockAnalyze = jest.fn();
jest.mock('@libs/models/user', () => ({ UserModel: { findOne: mockUser } }));
jest.mock('@libs/ingestion/persist', () => ({ ingestApp: mockIngest }));
jest.mock('@libs/services/review-analysis', () => ({ analyzeReviews: mockAnalyze }));
const { update } = require('../update');
const { Types } = require('mongoose');
const appId = '507f1f77bcf86cd799439012';
const ownerId = '507f1f77bcf86cd799439011';

beforeEach(() => {
  mockUser.mockReset().mockResolvedValue({ _id: new Types.ObjectId(ownerId), uid: 'firebase-owner', apps: [{ _id: new Types.ObjectId(appId), store: 'GooglePlay', appId: 'example.app' }] });
  mockIngest.mockReset().mockResolvedValue({ changes: [], createdIds: [] });
  process.env.AI_REVIEW_JOBS_ENABLED = 'false';
  mockAnalyze.mockReset().mockResolvedValue([]);
});

it('checks all requested apps before starting collection and never borrows another owner', async () => {
  await expect(update([appId, '507f1f77bcf86cd799439099'], 'firebase-owner')).rejects.toMatchObject({ statusCode: 403 });
  expect(mockUser).toHaveBeenCalledWith({ uid: 'firebase-owner' });
  expect(mockIngest).not.toHaveBeenCalled();
  expect(mockAnalyze).not.toHaveBeenCalled();
});

it('handles an empty store response and derives analysis context from the owner record', async () => {
  await expect(update([appId], 'firebase-owner')).resolves.toEqual({ processed: [appId] });
  expect(mockIngest).toHaveBeenCalledWith({ tenantId: ownerId, appId, actorUid: 'firebase-owner', store: 'GooglePlay', externalAppId: 'example.app' }, undefined);
  expect(mockAnalyze).not.toHaveBeenCalled();
});

it.each([{ ids: [] }, { ids: ['invalid'] }, { ids: [appId, appId] }, { ids: Array(11).fill(appId) }])('rejects malformed/duplicate/unbounded IDs: %#', async ({ ids }) => {
  await expect(update(ids, 'firebase-owner')).rejects.toMatchObject({ statusCode: 400 });
  expect(mockUser).not.toHaveBeenCalled();
});
export {};
