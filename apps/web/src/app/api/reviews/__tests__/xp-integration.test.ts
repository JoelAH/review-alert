/** @jest-environment node */
import { Types } from 'mongoose';
import { NextRequest } from 'next/server';
import { PUT } from '../route';
import { XPService } from '@/lib/services/xp';
import { XPAction } from '@/types/gamification';
import UserModel from '@/lib/models/server/user';
import ReviewModel from '@/lib/models/server/review';

jest.mock('next/headers', () => ({ cookies: () => ({ get: () => ({ value: 'session' }) }) }));
jest.mock('firebase-admin', () => ({ auth: () => ({ verifySessionCookie: async () => ({ uid: 'firebase-owner' }) }) }));
jest.mock('@/lib/firebase/admin.config', () => ({ initAdminApp: jest.fn() }));
jest.mock('@/lib/db/db', () => ({ __esModule: true, default: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/services/xp', () => ({ XPService: { awardXP: jest.fn() } }));
jest.mock('@/lib/models/server/user', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('@/lib/models/server/review', () => ({ __esModule: true, default: { findOneAndUpdate: jest.fn() } }));
jest.mock('@/lib/middleware/rateLimit', () => ({ rateLimit: () => ({ success: true, remaining: 49 }), getRateLimitIdentifier: () => 'test' }));

const ownerId = '507f1f77bcf86cd799439011';
const reviewId = '507f1f77bcf86cd799439012';
const questId = '507f1f77bcf86cd799439013';
const review = { _id: reviewId, user: ownerId, appId: '507f1f77bcf86cd799439014' };

beforeEach(() => {
  jest.clearAllMocks();
  (UserModel.findOne as jest.Mock).mockResolvedValue({ _id: ownerId, uid: 'firebase-owner' });
  (ReviewModel.findOneAndUpdate as jest.Mock).mockResolvedValue(review);
  (XPService.awardXP as jest.Mock).mockResolvedValue(null);
});

it.each([questId, null])('links/unlinks a review and awards XP to the authenticated UID (quest %s)', async linkedQuest => {
  const response = await PUT(new NextRequest('https://example.test/api/reviews', {
    method: 'PUT', body: JSON.stringify({ reviewId, questId: linkedQuest, user: 'attacker' }),
  }));
  expect(response.status).toBe(200);
  expect(ReviewModel.findOneAndUpdate).toHaveBeenCalledWith(
    { _id: new Types.ObjectId(reviewId), user: ownerId },
    { questId: linkedQuest ? new Types.ObjectId(linkedQuest) : null, updatedAt: expect.any(Date) },
    { new: true, lean: true },
  );
  expect(XPService.awardXP).toHaveBeenCalledWith('firebase-owner', XPAction.REVIEW_INTERACTION, {
    reviewId, questId: linkedQuest, action: linkedQuest ? 'linked_to_quest' : 'unlinked_from_quest',
  });
});

it('does not award XP when a review belongs to another user or is missing', async () => {
  (ReviewModel.findOneAndUpdate as jest.Mock).mockResolvedValue(null);
  const response = await PUT(new NextRequest('https://example.test/api/reviews', { method: 'PUT', body: JSON.stringify({ reviewId }) }));
  expect(response.status).toBe(404);
  expect(XPService.awardXP).not.toHaveBeenCalled();
});

it('rejects malformed identifiers before issuing a database update', async () => {
  const response = await PUT(new NextRequest('https://example.test/api/reviews', { method: 'PUT', body: '{"reviewId":"not-an-objectid"}' }));
  expect(response.status).toBe(400);
  expect(ReviewModel.findOneAndUpdate).not.toHaveBeenCalled();
  expect(XPService.awardXP).not.toHaveBeenCalled();
});
