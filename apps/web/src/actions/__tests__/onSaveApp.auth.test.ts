/** @jest-environment node */
import { onSaveApp } from '../onSaveApp';
import { getUser } from '@/lib/db/user';

jest.mock('@/lib/services/middleware', () => ({ checkAuth: async () => ({ uid: 'firebase-owner' }) }));
jest.mock('@/lib/db/db', () => ({ __esModule: true, default: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/db/user', () => ({ getUser: jest.fn() }));
jest.mock('@/lib/db/subscription', () => ({ getSubscriptionByUid: jest.fn().mockResolvedValue(null) }));
jest.mock('next/headers', () => ({ cookies: () => ({ get: () => ({ value: 'server-session-cookie' }) }) }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));

it('forwards the HTTP-only session server-to-server without returning it to the browser', async () => {
  const user = { apps: [] as any[], save: jest.fn() };
  user.save.mockResolvedValue(user);
  (getUser as jest.Mock).mockResolvedValue(user);
  global.fetch = jest.fn().mockResolvedValue({ ok: true });
  const form = new FormData();
  form.set('store', 'GooglePlay'); form.set('url', 'https://play.google.com/store/apps/details?id=example.app'); form.set('appName', 'Example');
  const result = await onSaveApp(null, form);
  expect(result.success).toBe(true);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/update-reviews'), expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer server-session-cookie' }) }));
  expect(JSON.stringify(result)).not.toContain('server-session-cookie');
});
