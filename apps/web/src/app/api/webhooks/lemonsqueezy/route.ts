import 'server-only';
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/db/db';
import { getUser } from '@/lib/db/user';
import { billingPolicy, parseSubscriptionEvent } from '@/lib/billing/subscription-event';
import { applySubscriptionEvent } from '@/lib/billing/apply-subscription-event';
export const dynamic = 'force-dynamic';
const reply = (message: string, status = 200) => new NextResponse(message, { status, headers: { 'Cache-Control': 'no-store' } });
async function boundedBody(request: NextRequest) {
  if (!request.body) throw new Error('Missing body');
  const reader = request.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 131072) { await reader.cancel(); throw new Error('Body limit'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}
export async function POST(request: NextRequest) {
  const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET, policy = billingPolicy();
  if (!secret || !policy) return reply('Webhook configuration unavailable', 503);
  const signature = request.headers.get('X-Signature') || '';
  if (!/^[a-f0-9]{64}$/i.test(signature)) return reply('Invalid signature', 401);
  let body: Buffer;
  try { body = await boundedBody(request); } catch { return reply('Invalid webhook body', 413); }
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return reply('Invalid signature', 401);
  let payload: unknown;
  try { payload = JSON.parse(body.toString('utf8')); } catch { return reply('Invalid JSON', 400); }
  const event = parseSubscriptionEvent(payload, policy);
  if (event === 'unhandled') return reply('OK');
  if (!event) return reply('Webhook does not match billing policy', 400);
  try {
    await dbConnect();
    if (!await getUser(event.uid)) return reply('OK');
    const result = await applySubscriptionEvent(event);
    // Ask the provider to retry out-of-order initial events or conflicting bindings.
    if (result === 'conflict') return reply('Subscription association conflict', 409);
    return reply('OK');
  } catch {
    console.error('billing_webhook_failed', { operation: 'apply_subscription' });
    return reply('Webhook temporarily unavailable', 503);
  }
}
