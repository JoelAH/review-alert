/** @jest-environment node */
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { PUT } from '../[questId]/route';
import { XPService } from '@/lib/services/xp';
import { XPAction } from '@/types/gamification';
import UserModel from '@/lib/models/server/user';
import QuestModel from '@/lib/models/server/quest';

jest.mock('next/headers', () => ({ cookies: () => ({ get: () => ({ value: 'session' }) }) }));
jest.mock('firebase-admin', () => ({ auth: () => ({ verifySessionCookie: async () => ({ uid: 'firebase-owner' }) }) }));
jest.mock('@/lib/firebase/admin.config', () => ({ initAdminApp: jest.fn() }));
jest.mock('@/lib/db/db', () => ({ __esModule: true, default: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/services/xp', () => ({ XPService: { awardXP: jest.fn() } }));
jest.mock('@/lib/models/server/user', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('@/lib/models/server/review', () => ({ __esModule: true, default: { findOne: jest.fn(), findOneAndUpdate: jest.fn() } }));
jest.mock('@/lib/models/server/quest', () => ({
  ...jest.requireActual('@/lib/models/client/quest'),
  __esModule: true, default: jest.fn(), formatQuest: (quest: any) => quest,
}));

const quest = { _id: '507f1f77bcf86cd799439012', user: '507f1f77bcf86cd799439011', title: 'Fix login', type: 'BUG', priority: 'HIGH', state: 'OPEN' };
const xp = { xpAwarded: 10, totalXP: 100, levelUp: false, badgesEarned: [] };

beforeEach(() => {
  jest.clearAllMocks();
  (UserModel.findOne as jest.Mock).mockResolvedValue({ _id: quest.user, uid: 'firebase-owner' });
  (QuestModel as unknown as jest.Mock).mockImplementation(() => ({ save: jest.fn().mockResolvedValue(quest) }));
  QuestModel.findOne = jest.fn().mockResolvedValue(quest);
  QuestModel.findOneAndUpdate = jest.fn().mockResolvedValue({ ...quest, state: 'DONE' });
  (XPService.awardXP as jest.Mock).mockResolvedValue(xp);
});

it('creates a quest and awards XP using the verified Firebase UID, not body identity', async () => {
  const response = await POST(new NextRequest('https://example.test/api/quests', {
    method: 'POST', body: JSON.stringify({ title: quest.title, type: 'BUG', priority: 'HIGH', user: 'attacker' }),
  }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ quest, xpAwarded: xp });
  expect(XPService.awardXP).toHaveBeenCalledWith('firebase-owner', XPAction.QUEST_CREATED, expect.objectContaining({ questId: quest._id }));
  expect(QuestModel).toHaveBeenCalledWith(expect.objectContaining({ user: quest.user }));
});

it('awards completion XP only for an actual state transition', async () => {
  const response = await PUT(new NextRequest('https://example.test/api/quests/task', { method: 'PUT', body: '{"state":"DONE"}' }), { params: { questId: quest._id } });
  expect(response.status).toBe(200);
  expect(XPService.awardXP).toHaveBeenCalledWith('firebase-owner', XPAction.QUEST_COMPLETED, expect.objectContaining({ previousState: 'OPEN', newState: 'DONE' }));
  (XPService.awardXP as jest.Mock).mockClear();
  (QuestModel.findOne as jest.Mock).mockResolvedValue({ ...quest, state: 'DONE' });
  await PUT(new NextRequest('https://example.test/api/quests/task', { method: 'PUT', body: '{"state":"DONE"}' }), { params: { questId: quest._id } });
  expect(XPService.awardXP).not.toHaveBeenCalled();
});

it('preserves successful quest creation when the optional XP service fails', async () => {
  (XPService.awardXP as jest.Mock).mockRejectedValue(new Error('XP unavailable'));
  const response = await POST(new NextRequest('https://example.test/api/quests', { method: 'POST', body: JSON.stringify({ title: quest.title, type: 'BUG', priority: 'HIGH' }) }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ quest });
});

it('does not award XP or write a quest when authentication has no matching user', async () => {
  (UserModel.findOne as jest.Mock).mockResolvedValue(null);
  const response = await POST(new NextRequest('https://example.test/api/quests', { method: 'POST', body: '{}' }));
  expect(response.status).toBe(404);
  expect(QuestModel).not.toHaveBeenCalled();
  expect(XPService.awardXP).not.toHaveBeenCalled();
});
