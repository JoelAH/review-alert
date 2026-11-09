const mockCreate = jest.fn();
const mockReviews = jest.fn();
const mockFindUsers = jest.fn();
const mockSubscription = jest.fn();
const mockReviewModel = Object.assign(jest.fn(), {
  find: jest.fn(), findOneAndUpdate: jest.fn(), updateMany: jest.fn(),
});
const mockAudit = jest.fn();

jest.mock('@libs/ai/provider', () => ({ invokeClassification: mockCreate }));
jest.mock('@libs/ai/usage', () => ({ reserveUsage: jest.fn().mockResolvedValue({}), settleUsage: jest.fn().mockResolvedValue(undefined) }));
jest.mock('google-play-scraper', () => ({ __esModule: true, default: { reviews: mockReviews, sort: { NEWEST: 'newest' } } }));
jest.mock('app-store-scraper', () => ({ __esModule: true, default: { reviews: jest.fn(), sort: { RECENT: 'recent' } } }));
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('@libs/models/user', () => ({ UserModel: { find: mockFindUsers } }));
jest.mock('@libs/models/review', () => ({ ReviewModel: mockReviewModel }));
jest.mock('@libs/models/subscription', () => ({ SubscriptionModel: { findOne: mockSubscription } }));
jest.mock('@libs/models/audit-log', () => ({ AuditLogModel: { create: mockAudit } }));

const { Types } = require('mongoose');
const { processApps } = require('../process');

const userId = new Types.ObjectId('507f1f77bcf86cd799439011');
const appId = new Types.ObjectId('507f1f77bcf86cd799439012');
const reviewId = new Types.ObjectId('507f1f77bcf86cd799439013');
const sourceReview = { userName: 'Synthetic reviewer', text: 'Freezes after login.', date: new Date('2026-11-08T10:00:00Z'), score: 1 };
const classification = { id: reviewId.toString(), sentiment: 'NEGATIVE', category: 'BUG', priority: 'HIGH', summary: 'Login freezes the application.' };

describe('scheduled review lifecycle with real classification/persistence orchestration and mocked boundaries', () => {
  let saved: any;

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-11-08T12:00:00Z') });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockFindUsers.mockResolvedValue([{ _id: userId, uid: 'firebase-owner', email: 'owner@example.test', apps: [{ _id: appId, store: 'GooglePlay', appId: 'test.app' }] }]);
    mockSubscription.mockResolvedValue(null);
    mockReviews.mockResolvedValue({ data: [sourceReview] });
    mockReviewModel.find.mockResolvedValue([]);
    mockReviewModel.mockImplementation((data: any) => {
      saved = { ...data, _id: reviewId, save: jest.fn().mockResolvedValue(undefined) };
      return saved;
    });
    mockReviewModel.findOneAndUpdate.mockImplementation(async (_filter: any, update: any) => Object.assign(saved, update.$set));
    mockReviewModel.updateMany.mockResolvedValue({ modifiedCount: 1 });
    mockAudit.mockResolvedValue({});
    mockCreate.mockReset().mockResolvedValue({ parsed: { results: [classification] }, usage: { inputTokens: 100, outputTokens: 20 } });
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true });
  });

  afterEach(() => jest.useRealTimers());

  it('normalizes, saves, classifies, updates, audits, and notifies for one new review', async () => {
    await processApps();
    expect(mockReviews).toHaveBeenCalledWith({ appId: 'test.app', sort: 'newest', num: 10 });
    expect(saved).toEqual(expect.objectContaining({ user: userId, appId, name: sourceReview.userName, comment: sourceReview.text, rating: 1 }));
    expect(saved.save).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockCreate.mock.calls[0][0][1].content)).toEqual([{ id: reviewId.toString(), text: sourceReview.text }]);
    expect(saved.save.mock.invocationCallOrder[0]).toBeLessThan(mockCreate.mock.invocationCallOrder[0]);
    expect(mockReviewModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: reviewId, user: userId, appId },
      expect.objectContaining({ $set: expect.objectContaining({ sentiment: 'NEGATIVE', priority: 'HIGH', quest: 'BUG', summary: classification.summary, analysisStatus: 'classified' }) }),
      { new: true, runValidators: true },
    );
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ event: 'REVIEW_CREATED', user: userId, appId }));
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ event: 'REVIEW_CLASSIFIED', user: userId }));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const email = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
    expect(email.to).toBe('owner@example.test');
    expect(email.message).toContain(sourceReview.text);
    expect(email.message).toContain('BUG');
  });

  it('does not save, classify, or notify a review already found in the database', async () => {
    mockReviewModel.find.mockResolvedValue([{ _id: reviewId }]);
    await processApps();
    expect(mockReviewModel.find).toHaveBeenCalledWith({ user: userId, appId, name: sourceReview.userName, date: sourceReview.date }, null, { limit: 1 });
    expect(mockReviewModel).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('retains the collected review and audits failure if the model provider is unavailable', async () => {
    mockCreate.mockRejectedValue(new Error('provider unavailable'));
    await expect(processApps()).resolves.toBeUndefined();
    expect(saved.save).toHaveBeenCalledTimes(1);
    expect(mockReviewModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({
      user: userId, event: 'REVIEW_CLASSIFICATION_FAILED', status: 'ERROR', meta: { reviewIds: [reviewId.toString()] },
    }));
  });

  it.each([{ data: [] }, { data: [{ ...sourceReview, date: new Date('2026-11-01') }] }])('avoids model work when no reviews are eligible ($data)', async ({ data }) => {
    mockReviews.mockResolvedValue({ data });
    await processApps();
    expect(mockReviewModel).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('propagates collector failure to the scheduled handler instead of reporting success', async () => {
    mockReviews.mockRejectedValue(new Error('store unavailable'));
    await expect(processApps()).rejects.toThrow('store unavailable');
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

export {};
