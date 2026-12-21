/**
 * @jest-environment node
 */

import { NextRequest } from 'next/server';
import { GET, POST } from '../route';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
import dbConnect from '@/lib/db/db';
import QuestModel, { QuestType, QuestPriority, QuestState } from '@/lib/models/server/quest';
import UserModel from '@/lib/models/server/user';
import ReviewModel from '@/lib/models/server/review';

jest.mock('@/lib/services/xp', () => ({ XPService: { awardXP: jest.fn().mockResolvedValue(null) } }));

// Mock dependencies
jest.mock('next/headers', () => ({
  cookies: jest.fn(),
}));

jest.mock('firebase-admin', () => ({
  auth: jest.fn(),
}));

jest.mock('@/lib/firebase/admin.config', () => ({
  initAdminApp: jest.fn(),
}));

jest.mock('@/lib/db/db', () => jest.fn());

jest.mock('@/lib/models/server/quest', () => ({
  __esModule: true,
  default: jest.fn(),
  QuestType: {
    BUG: 'BUG',
    FEATURE_REQUEST: 'FEATURE_REQUEST',
    UI: 'UI',
    PERFORMANCE: 'PERFORMANCE',
    PRICING: 'PRICING',
    ONBOARDING: 'ONBOARDING',
    OTHER: 'OTHER',
  },
  QuestPriority: {
    HIGH: 'HIGH',
    MEDIUM: 'MEDIUM',
    LOW: 'LOW',
  },
  QuestState: {
    OPEN: 'OPEN',
    IN_PROGRESS: 'IN_PROGRESS',
    DONE: 'DONE',
  },
  formatQuest: jest.fn(),
}));

jest.mock('@/lib/models/server/user', () => ({
  __esModule: true,
  default: {
    findOne: jest.fn(),
  },
}));

jest.mock('@/lib/models/server/review', () => ({
  __esModule: true,
  default: {
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
  },
}));

jest.mock('@/lib/constants', () => ({
  __esModule: true,
  default: {
    sessionCookieName: 'session',
  },
}));

const mockCookies = cookies as jest.MockedFunction<typeof cookies>;
const mockAuth = auth as jest.MockedFunction<typeof auth>;
const mockDbConnect = dbConnect as jest.MockedFunction<typeof dbConnect>;
const mockQuestModel = QuestModel as jest.Mocked<typeof QuestModel>;
const mockUserModel = UserModel as jest.Mocked<typeof UserModel>;
const mockReviewModel = ReviewModel as jest.Mocked<typeof ReviewModel>;

describe('/api/quests', () => {
  const mockUser = {
    _id: 'user123',
    uid: 'firebase-uid-123',
    email: 'test@example.com',
  };

  const mockQuest = {
    _id: 'quest123',
    user: 'user123',
    title: 'Fix login bug',
    details: 'Users cannot log in with Google',
    type: QuestType.BUG,
    priority: QuestPriority.HIGH,
    state: QuestState.OPEN,
    createdAt: new Date('2023-01-01'),
    updatedAt: new Date('2023-01-01'),
    toObject: () => ({
      _id: 'quest123',
      user: 'user123',
      title: 'Fix login bug',
      details: 'Users cannot log in with Google',
      type: QuestType.BUG,
      priority: QuestPriority.HIGH,
      state: QuestState.OPEN,
      createdAt: new Date('2023-01-01'),
      updatedAt: new Date('2023-01-01'),
    }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Mock successful authentication by default
    mockCookies.mockReturnValue({
      get: jest.fn().mockReturnValue({ value: 'valid-session-cookie' }),
    } as any);
    
    mockAuth.mockReturnValue({
      verifySessionCookie: jest.fn().mockResolvedValue({ uid: 'firebase-uid-123' }),
    } as any);
    
    mockDbConnect.mockResolvedValue({ conn: null });
    mockUserModel.findOne.mockResolvedValue(mockUser);
  });

  describe('GET /api/quests', () => {
    beforeEach(() => {
      (mockQuestModel as any).find = jest.fn().mockResolvedValue([mockQuest]);
      (mockQuestModel as any).countDocuments = jest.fn().mockResolvedValue(1);
      (mockQuestModel as any).aggregate = jest.fn().mockResolvedValue([
        {
          _id: 'quest123',
          user: 'user123',
          title: 'Fix login bug',
          details: 'Users cannot log in with Google',
          type: QuestType.BUG,
          priority: QuestPriority.HIGH,
          state: QuestState.OPEN,
          createdAt: new Date('2023-01-01'),
          updatedAt: new Date('2023-01-01'),
        },
      ]);
    });

    it('should fetch user quests successfully', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.quests).toHaveLength(1);
      expect(data.totalCount).toBe(1);
      expect(data.quests[0].title).toBe('Fix login bug');
    });

    it('should handle pagination parameters', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?page=2&limit=10');
      
      await GET(request);

      expect((mockQuestModel as any).aggregate).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ $skip: 10 }),
          expect.objectContaining({ $limit: 10 }),
        ])
      );
    });

    it('should filter by state', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?state=OPEN');
      
      await GET(request);

      expect((mockQuestModel as any).aggregate).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ $match: { user: 'user123', state: 'OPEN' } }),
        ])
      );
    });

    it('should filter by priority', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?priority=HIGH');
      
      await GET(request);

      expect((mockQuestModel as any).aggregate).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ $match: { user: 'user123', priority: 'HIGH' } }),
        ])
      );
    });

    it('should filter by type', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?type=BUG');
      
      await GET(request);

      expect((mockQuestModel as any).aggregate).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ $match: { user: 'user123', type: 'BUG' } }),
        ])
      );
    });

    it('should return 400 for invalid pagination parameters', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?page=0&limit=-1');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Invalid pagination parameters');
    });

    it('should return 400 for invalid state parameter', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?state=INVALID');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Invalid state');
    });

    it('should return 400 for invalid priority parameter', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?priority=INVALID');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Invalid priority');
    });

    it('should return 400 for invalid type parameter', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests?type=INVALID');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Invalid type');
    });

    it('should return 401 when no session cookie', async () => {
      mockCookies.mockReturnValue({
        get: jest.fn().mockReturnValue(undefined),
      } as any);

      const request = new NextRequest('http://localhost:3000/api/quests');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(401);
      expect(data.error).toContain('Unauthorized');
    });

    it('should return 401 when session cookie is invalid', async () => {
      mockAuth.mockReturnValue({
        verifySessionCookie: jest.fn().mockRejectedValue(new Error('Invalid session')),
      } as any);

      const request = new NextRequest('http://localhost:3000/api/quests');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(401);
      expect(data.error).toContain('Unauthorized');
    });

    it('should return 404 when user not found', async () => {
      mockUserModel.findOne = jest.fn().mockResolvedValue(null);

      const request = new NextRequest('http://localhost:3000/api/quests');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(404);
      expect(data.error).toBe('User not found');
    });

    it('should return 500 on database error', async () => {
      (mockQuestModel as any).countDocuments = jest.fn().mockRejectedValue(new Error('Database error'));

      const request = new NextRequest('http://localhost:3000/api/quests');
      
      const response = await GET(request);
      const data = await response.json();

      expect(response.status).toBe(500);
      expect(data.error).toBe('Internal server error');
    });
  });

  describe('POST /api/quests', () => {
    const validQuestData = {
      title: 'Fix login bug',
      details: 'Users cannot log in with Google',
      type: QuestType.BUG,
      priority: QuestPriority.HIGH,
    };

    beforeEach(() => {
      (mockQuestModel as any).mockImplementation(() => ({
        save: jest.fn().mockResolvedValue(mockQuest),
      }));
      // Mock formatQuest function
      const { formatQuest } = require('@/lib/models/server/quest');
      formatQuest.mockReturnValue({
        _id: 'quest123',
        user: 'user123',
        title: 'Fix login bug',
        details: 'Users cannot log in with Google',
        type: QuestType.BUG,
        priority: QuestPriority.HIGH,
        state: QuestState.OPEN,
        createdAt: new Date('2023-01-01'),
        updatedAt: new Date('2023-01-01'),
      });
    });

    it('should create quest successfully', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(validQuestData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(201);
      expect(data.quest.title).toBe('Fix login bug');
      expect(data.quest.type).toBe(QuestType.BUG);
      expect(data.quest.priority).toBe(QuestPriority.HIGH);
      expect(data.quest.state).toBe(QuestState.OPEN);
    });

    it('should create quest with reviewId', async () => {
      const mockReview = { _id: 'review123', user: 'user123' };
      mockReviewModel.findOne.mockResolvedValue(mockReview);

      const questDataWithReview = {
        ...validQuestData,
        reviewId: 'review123',
      };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(questDataWithReview),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(201);
      expect(mockReviewModel.findOne).toHaveBeenCalledWith({
        _id: 'review123',
        user: 'user123',
      });
    });

    it('should update review with quest ID when quest is created from review', async () => {
      const mockReview = { _id: 'review123', user: 'user123' };
      const mockSavedQuest = { _id: 'quest123', ...validQuestData };
      
      mockReviewModel.findOne.mockResolvedValue(mockReview);
      mockReviewModel.findOneAndUpdate.mockResolvedValue({ ...mockReview, questId: 'quest123' });
      
      (mockQuestModel as any).mockImplementation(() => ({
        save: jest.fn().mockResolvedValue(mockSavedQuest),
      }));

      const questDataWithReview = {
        ...validQuestData,
        reviewId: 'review123',
      };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(questDataWithReview),
      });
      
      const response = await POST(request);

      expect(response.status).toBe(201);
      expect(mockReviewModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: 'review123', user: 'user123' },
        { questId: 'quest123', updatedAt: expect.any(Date) },
        { new: true }
      );
    });

    it('should return 400 for missing title', async () => {
      const invalidData = { ...validQuestData };
      delete (invalidData as any).title;

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Title is required');
    });

    it('should return 400 for empty title', async () => {
      const invalidData = { ...validQuestData, title: '   ' };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Title is required');
    });

    it('should return 400 for missing type', async () => {
      const invalidData = { ...validQuestData };
      delete (invalidData as any).type;

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Type is required');
    });

    it('should return 400 for invalid type', async () => {
      const invalidData = { ...validQuestData, type: 'INVALID_TYPE' };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Type is required');
    });

    it('should return 400 for missing priority', async () => {
      const invalidData = { ...validQuestData };
      delete (invalidData as any).priority;

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Priority is required');
    });

    it('should return 400 for invalid priority', async () => {
      const invalidData = { ...validQuestData, priority: 'INVALID_PRIORITY' };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Priority is required');
    });

    it('should return 400 for invalid state', async () => {
      const invalidData = { ...validQuestData, state: 'INVALID_STATE' };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('State must be one of');
    });

    it('should return 400 for non-string details', async () => {
      const invalidData = { ...validQuestData, details: 123 };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Details must be a string');
    });

    it('should return 404 for invalid reviewId', async () => {
      mockReviewModel.findOne.mockResolvedValue(null);

      const invalidData = { ...validQuestData, reviewId: 'invalid-review-id' };

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(invalidData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(404);
      expect(data.error).toContain('Review not found');
    });

    it('should return 400 for invalid JSON', async () => {
      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: 'invalid json',
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toContain('Invalid JSON');
    });

    it('should return 401 when not authenticated', async () => {
      mockCookies.mockReturnValue({
        get: jest.fn().mockReturnValue(undefined),
      } as any);

      const request = new NextRequest('http://localhost:3000/api/quests', {
        method: 'POST',
        body: JSON.stringify(validQuestData),
      });
      
      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(401);
      expect(data.error).toContain('Unauthorized');
    });
  });

});
