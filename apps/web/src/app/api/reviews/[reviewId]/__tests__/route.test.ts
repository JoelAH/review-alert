/** @jest-environment node */
import { NextRequest } from 'next/server';
import { GET, DELETE } from '../route';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
import ReviewModel from '@/lib/models/server/review';
import UserModel from '@/lib/models/server/user';

jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('firebase-admin', () => ({ auth: jest.fn() }));
jest.mock('@/lib/firebase/admin.config', () => ({ initAdminApp: jest.fn() }));
jest.mock('@/lib/db/db', () => ({ __esModule: true, default: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/models/server/user', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('@/lib/models/server/review', () => ({
  __esModule: true,
  default: { findOne: jest.fn(), findOneAndDelete: jest.fn() },
  formatReview: jest.fn(value => ({ ...value, _id: value._id.toString() })),
}));

const user = { _id: '507f1f77bcf86cd799439011', uid: 'firebase-owner' };
const review = { _id: '507f1f77bcf86cd799439012', user: user._id, comment: 'Freezes after login' };
const models = ReviewModel as jest.Mocked<typeof ReviewModel>;

beforeEach(() => {
  jest.clearAllMocks();
  (cookies as jest.Mock).mockReturnValue({ get: () => ({ value: 'test-session' }) });
  (auth as unknown as jest.Mock).mockReturnValue({ verifySessionCookie: jest.fn().mockResolvedValue({ uid: user.uid }) });
  (UserModel.findOne as jest.Mock).mockResolvedValue(user);
  models.findOne.mockResolvedValue(review);
  models.findOneAndDelete.mockResolvedValue(review);
});

describe.each([['GET', GET, 'findOne'], ['DELETE', DELETE, 'findOneAndDelete']] as const)('review detail %s', (method, handler, operation) => {
  const request = () => new NextRequest(`https://example.test/api/reviews/${review._id}`, { method });
  const params = { params: { reviewId: review._id } };

  it('scopes the operation to the authenticated MongoDB owner', async () => {
    const response = await handler(request(), params);
    expect(response.status).toBe(200);
    expect(models[operation]).toHaveBeenCalledWith({ _id: review._id, user: user._id });
    if (method === 'GET') expect(await response.json()).toEqual(review);
    else expect(await response.json()).toEqual({ message: 'Review deleted successfully' });
  });

  it('returns 404 for missing or foreign reviews', async () => {
    (models[operation] as jest.Mock).mockResolvedValue(null);
    expect((await handler(request(), params)).status).toBe(404);
  });

  it('does not query reviews when unauthenticated', async () => {
    (cookies as jest.Mock).mockReturnValue({ get: () => undefined });
    expect((await handler(request(), params)).status).toBe(401);
    expect(models[operation]).not.toHaveBeenCalled();
  });

  it('rejects a revoked or invalid session before accessing reviews', async () => {
    (auth as unknown as jest.Mock).mockReturnValue({ verifySessionCookie: jest.fn().mockRejectedValue(new Error('revoked')) });
    expect((await handler(request(), params)).status).toBe(401);
    expect(models[operation]).not.toHaveBeenCalled();
  });

  it('maps invalid ObjectId errors to 400', async () => {
    (models[operation] as jest.Mock).mockRejectedValue(Object.assign(new Error('invalid ID'), { name: 'CastError' }));
    expect((await handler(request(), params)).status).toBe(400);
  });

  it('returns a safe error on unexpected database failure', async () => {
    (models[operation] as jest.Mock).mockRejectedValue(new Error('private database details'));
    const response = await handler(request(), params);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal server error' });
  });
});
