const mockClassify = jest.fn();
const mockReview = { findOneAndUpdate: jest.fn(), updateMany: jest.fn() };
jest.mock('../classify', () => ({ classifyReviews: mockClassify }));
jest.mock('@libs/models/review', () => ({ ReviewModel: mockReview }));
const { analyzeReviews } = require('../review-analysis');
const { AIError } = require('@libs/ai/errors');
const { Types } = require('mongoose');
const context = { tenantId: '507f1f77bcf86cd799439011', actorUid: 'firebase-owner', appIds: ['507f1f77bcf86cd799439012'] };
const review = { id: '507f1f77bcf86cd799439013', appId: context.appIds[0], text: 'Login freezes.' };
const result = { id: review.id, sentiment: 'NEGATIVE', category: 'BUG', priority: 'HIGH', summary: 'Login freezes.' };

beforeEach(() => {
  mockClassify.mockReset().mockResolvedValue([result]);
  mockReview.findOneAndUpdate.mockReset().mockResolvedValue({ _id: review.id });
  mockReview.updateMany.mockReset().mockResolvedValue({});
});

it('scopes every classification write to its submitted review, owner, and exact app', async () => {
  await analyzeReviews([review], context);
  expect(mockReview.findOneAndUpdate).toHaveBeenCalledWith({
    _id: new Types.ObjectId(review.id), user: new Types.ObjectId(context.tenantId), appId: new Types.ObjectId(review.appId),
  }, expect.objectContaining({ $set: expect.objectContaining({ analysisStatus: 'classified', summary: result.summary }) }), { new: true, runValidators: true });
});

it('validates the complete output before any write, including when the classifier boundary is mocked', async () => {
  mockClassify.mockResolvedValue([{ ...result, id: '507f1f77bcf86cd799439099' }]);
  await expect(analyzeReviews([review], context)).rejects.toThrow('AI_INVALID_OUTPUT');
  expect(mockReview.findOneAndUpdate).not.toHaveBeenCalled();
  expect(mockReview.updateMany).toHaveBeenCalledWith(expect.objectContaining({ user: new Types.ObjectId(context.tenantId) }), expect.objectContaining({ $set: { analysisStatus: 'failed', analysisErrorCode: 'AI_INVALID_OUTPUT' } }));
});

it('does not call AI for an app outside the authorized scope', async () => {
  await expect(analyzeReviews([{ ...review, appId: '507f1f77bcf86cd799439099' }], context)).rejects.toThrow('AI_INVALID_INPUT');
  expect(mockClassify).not.toHaveBeenCalled();
  expect(mockReview.findOneAndUpdate).not.toHaveBeenCalled();
});

it.each(['AI_DISABLED', 'AI_QUOTA_EXCEEDED', 'AI_TIME_BUDGET'])('keeps saved reviews deferred on %s', async code => {
  mockClassify.mockRejectedValue(new AIError(code));
  await expect(analyzeReviews([review], context)).rejects.toThrow(code);
  expect(mockReview.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    _id: { $in: [new Types.ObjectId(review.id)] }, user: new Types.ObjectId(context.tenantId),
    appId: { $in: [new Types.ObjectId(review.appId)] }, analysisStatus: { $ne: 'classified' },
  }), { $set: { analysisStatus: 'deferred', analysisErrorCode: code } });
});

it('does not notify for a review deleted or no longer owned before the update', async () => {
  mockReview.findOneAndUpdate.mockResolvedValue(null);
  await expect(analyzeReviews([review], context)).resolves.toEqual([]);
});

export {};
