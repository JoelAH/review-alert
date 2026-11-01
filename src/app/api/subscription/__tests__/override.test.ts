/** @jest-environment node */

jest.mock('server-only', () => ({}));
jest.mock('@/lib/services/middleware', () => ({ checkAuth: jest.fn() }));
jest.mock('@/lib/db/db', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@/lib/db/subscription', () => ({ getSubscriptionByUid: jest.fn() }));
jest.mock('@lemonsqueezy/lemonsqueezy.js', () => ({
  lemonSqueezySetup: jest.fn(), createCheckout: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { checkAuth } from '@/lib/services/middleware';
import { getSubscriptionByUid } from '@/lib/db/subscription';
import { createCheckout } from '@lemonsqueezy/lemonsqueezy.js';
import { GET } from '../status/route';
import { POST } from '../checkout/route';

const authMock = checkAuth as jest.Mock;
const subscriptionMock = getSubscriptionByUid as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  authMock.mockResolvedValue({ uid: 'user-1' });
});

it('reports granted access separately from the billing status', async () => {
  subscriptionMock.mockResolvedValue({ uid: 'user-1', proOverride: true, status: 'expired' });
  const response = await GET();
  expect(await response.json()).toEqual({ status: 'expired', isPro: true, proOverride: true });
  expect(subscriptionMock).toHaveBeenCalledWith('user-1');
});

it('blocks checkout for granted access before payment configuration or external calls', async () => {
  subscriptionMock.mockResolvedValue({ uid: 'user-1', proOverride: true });
  const response = await POST(new NextRequest('https://reviewquest.app/api/subscription/checkout', { method: 'POST' }));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: 'You already have Pro access.' });
  expect(createCheckout).not.toHaveBeenCalled();
});

it('does not accept an override supplied in the checkout request', async () => {
  subscriptionMock.mockResolvedValue(null);
  const savedKey = process.env.LEMONSQUEEZY_API_KEY;
  delete process.env.LEMONSQUEEZY_API_KEY;
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await POST(new NextRequest('https://reviewquest.app/api/subscription/checkout', {
      method: 'POST', body: JSON.stringify({ proOverride: true }),
    }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Service misconfigured: missing LEMONSQUEEZY_API_KEY' });
    expect(createCheckout).not.toHaveBeenCalled();
  } finally {
    if (savedKey === undefined) delete process.env.LEMONSQUEEZY_API_KEY;
    else process.env.LEMONSQUEEZY_API_KEY = savedKey;
    log.mockRestore();
  }
});

it('requires authentication to read subscription access', async () => {
  authMock.mockResolvedValue(null);
  const response = await GET();
  expect(response.status).toBe(401);
  expect(subscriptionMock).not.toHaveBeenCalled();
});
