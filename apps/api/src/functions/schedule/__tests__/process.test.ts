const mockCreate = jest.fn();
const mockIngest = jest.fn();
const mockFindUsers = jest.fn();
const mockSubscription = jest.fn();
const mockReviewModel = Object.assign(jest.fn(), {
  find: jest.fn(), findOneAndUpdate: jest.fn(), updateMany: jest.fn(),
});
const mockAudit = jest.fn();

jest.mock('@libs/ai/provider', () => ({ invokeClassification: mockCreate }));
jest.mock('@libs/ai/usage', () => ({ reserveUsage: jest.fn().mockResolvedValue({}), settleUsage: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@libs/ingestion/persist', () => ({ ingestApp: mockIngest }));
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
    process.env.AI_REVIEW_JOBS_ENABLED = 'false';
    saved = { _id: reviewId, user: userId, appId, name: sourceReview.userName, comment: sourceReview.text, date: sourceReview.date, rating: 1 };
    mockIngest.mockResolvedValue({ changes: [saved], createdIds: [String(reviewId)] });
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
    expect(mockIngest).toHaveBeenCalledWith(expect.objectContaining({ tenantId: String(userId), appId: String(appId), store: 'GooglePlay' }), expect.any(Number));
    expect(saved).toEqual(expect.objectContaining({ user: userId, appId, name: sourceReview.userName, comment: sourceReview.text, rating: 1 }));
    expect(mockIngest).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockCreate.mock.calls[0][0][1].content)).toEqual([{ id: reviewId.toString(), text: sourceReview.text }]);
    expect(mockIngest.mock.invocationCallOrder[0]).toBeLessThan(mockCreate.mock.invocationCallOrder[0]);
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

  it.each([[202, 'NOTIFICATION_ACCEPTED'], [503, 'NOTIFICATION_FAILED'], [0, 'NOTIFICATION_UNKNOWN']] as const)(
    'tracks email outcome %s without retrying or logging email contents', async (status, event) => {
      if (status) (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: status === 202, status });
      else (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('private error'));
      await processApps();
      const events = mockAudit.mock.calls.map(([entry]) => entry).filter(e => e.event.startsWith('NOTIFICATION_'));
      expect(events.map(e => e.event)).toEqual(['NOTIFICATION_ATTEMPT', event]);
      expect(events[1].meta.attemptId).toEqual(expect.any(String));
      expect(events[1].meta.attemptId).toBe(events[0].meta.attemptId);
      expect(events[1].meta.httpStatus).toBe(status || undefined);
      expect(JSON.stringify(events)).not.toMatch(/owner@|Freezes|private error/);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

  it('does not save, classify, or notify a review already found in the database', async () => {
    mockIngest.mockResolvedValue({ changes: [], createdIds: [] });
    await processApps();
    expect(mockIngest).toHaveBeenCalledTimes(1);
    expect(mockReviewModel).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('retains the collected review and audits failure if the model provider is unavailable', async () => {
    mockCreate.mockRejectedValue(new Error('provider unavailable'));
    await expect(processApps()).resolves.toBeUndefined();
    expect(mockIngest).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({
      user: userId, event: 'REVIEW_CLASSIFICATION_FAILED', status: 'ERROR', message: 'AI_PROVIDER_FAILED',
    }));
  });

  it('sends a basic email with classification disabled and never resends a claimed alert', async () => {
    process.env.AI_REVIEW_JOBS_ENABLED = 'true';
    process.env.AI_CLASSIFICATION_ENABLED = 'false';
    mockReviewModel.find.mockReturnValue({ sort: () => ({ limit: async () => [saved] }) });
    mockReviewModel.findOneAndUpdate.mockResolvedValueOnce(saved).mockResolvedValueOnce(null);
    try {
      await processApps();
      await processApps();
      expect(mockCreate).not.toHaveBeenCalled();
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).message).toContain(sourceReview.text);
    } finally { process.env.AI_CLASSIFICATION_ENABLED = 'true'; }
  });

  it('avoids model work when shared ingestion reports no changed reviews', async () => {
    mockIngest.mockResolvedValue({ changes: [], createdIds: [] });
    await processApps();
    expect(mockReviewModel).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('propagates collector failure to the scheduled handler instead of reporting success', async () => {
    const first = { _id: userId, uid: 'first', apps: [{ _id: appId, store: 'ChromeExt', appId: 'a'.repeat(32) }] };
    mockFindUsers.mockResolvedValueOnce([first, { ...first, _id: new Types.ObjectId(), uid: 'second' }]);
    mockIngest.mockRejectedValueOnce(new Error('store unavailable')).mockResolvedValueOnce({ changes: [], createdIds: [] });
    await expect(processApps()).rejects.toThrow('store unavailable');
    expect(mockIngest.mock.calls[1][0].actorUid).toBe('second');
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

export {};
