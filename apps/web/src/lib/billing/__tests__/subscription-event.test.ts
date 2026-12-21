/** @jest-environment node */
jest.mock('server-only', () => ({}));
import { parseSubscriptionEvent, eventDecision, billingPolicy } from '../subscription-event';
const policy = { storeId: '10', variantId: '20', testMode: false };
const payload = () => ({ meta: { event_name: 'subscription_created', custom_data: { uid: 'owner' }, test_mode: false }, data: { type: 'subscriptions', id: '123', attributes: {
  store_id: 10, variant_id: 20, customer_id: 30, test_mode: false, status: 'active', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', renews_at: null, ends_at: null,
} } });
function event() { const result = parseSubscriptionEvent(payload(), policy); if (!result || result === 'unhandled') throw Error('fixture'); return result; }
it.each(['store_id', 'variant_id', 'test_mode'])('rejects a signed but wrong-policy %s', field => {
  const input = payload(); (input.data.attributes as any)[field] = field === 'test_mode' ? true : 99;
  expect(parseSubscriptionEvent(input, policy)).toBeNull();
});
it('uses the real status instead of granting every created event active access', () => {
  const input = payload(); input.data.attributes.status = 'unpaid';
  expect(parseSubscriptionEvent(input, policy)).toMatchObject({ patch: { status: 'unpaid' } });
});
it.each(['updated_at', 'created_at'])('requires a valid provider %s', field => {
  const input = payload(); (input.data.attributes as any)[field] = 'invalid'; expect(parseSubscriptionEvent(input, policy)).toBeNull();
});
it('rejects malformed identifiers, status and metadata', () => {
  for (const mutate of [(p: any) => p.meta.custom_data.uid = { $ne: null }, (p: any) => p.data.id = '', (p: any) => p.data.attributes.status = '__proto__', (p: any) => p.data.attributes.ends_at = 'invalid', (p: any) => p.meta.test_mode = true]) {
    const input = payload(); mutate(input); expect(parseSubscriptionEvent(input, policy)).toBeNull();
  }
});
it('does not accept conflicting customer or active subscription associations', () => {
  expect(eventDecision({ uid: 'owner', lemonSqueezyCustomerId: '99' }, event())).toBe('conflict');
  expect(eventDecision({ uid: 'owner', lemonSqueezySubscriptionId: '456', status: 'active' }, event())).toBe('conflict');
  expect(eventDecision({ uid: 'owner', lemonSqueezySubscriptionId: '456', status: 'expired' }, event())).toBe('apply');
});
it('ignores duplicate and stale events, and prevents same-version reactivation after expiration', () => {
  const item = event();
  expect(eventDecision({ uid: 'owner', providerUpdatedAt: item.version, providerStateRank: item.rank }, item)).toBe('ignore');
  expect(eventDecision({ uid: 'owner', providerUpdatedAt: new Date('2026-01-03'), status: 'expired' }, item)).toBe('ignore');
  expect(eventDecision({ uid: 'owner', providerUpdatedAt: item.version, providerStateRank: 6, status: 'expired' }, item)).toBe('ignore');
});
it('requires creation before updates can establish a subscription binding', () => {
  const item = { ...event(), eventName: 'subscription_updated' };
  expect(eventDecision(null, item)).toBe('conflict');
  expect(eventDecision({ uid: 'owner', proOverride: true }, item)).toBe('conflict');
});
it('rejects unsupported billing environment configuration', () => {
  const original = { ...process.env };
  try {
    Object.assign(process.env, { LEMONSQUEEZY_STORE_ID: '10', LEMONSQUEEZY_VARIANT_ID: '20', LEMONSQUEEZY_TEST_MODE: 'invalid' });
    expect(billingPolicy()).toBeNull();
    process.env.LEMONSQUEEZY_TEST_MODE = 'false'; expect(billingPolicy()).toEqual(policy);
  } finally { process.env = original; }
});

it('uses the legacy last-write watermark to reject an older replay during upgrade', () => {
  expect(eventDecision({ uid: 'owner', lemonSqueezySubscriptionId: '123', updatedAt: new Date('2026-01-03'), status: 'expired' }, event())).toBe('ignore');
});
