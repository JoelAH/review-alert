import 'server-only';
import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
import { initAdminApp } from '@/lib/firebase/admin.config';
import CONSTANTS from '@/lib/constants';
import { record, appIdPattern, documentIdPattern, parseDocumentList, parseDocumentAck, parseUploadGrant } from './contract';
import { demoSample } from './demo-sample';

const cookieName = 'app_review_document_demo';
export function demoBrowserEnabled() {
  return process.env.NODE_ENV === 'development' && process.env.DOCUMENT_DEMO_BROWSER_ENABLED === 'true';
}
async function jsonBounded(stream: ReadableStream<Uint8Array> | null, max: number) {
  if (!stream) throw new Error('Missing body');
  const reader = stream.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength;
    if (size > max) { await reader.cancel(); throw new Error('Too large'); } chunks.push(part.value); }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
const reply = (status: number, value: unknown) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
export async function bridgeDocumentDemo(request: NextRequest) {
  try {
    if (!demoBrowserEnabled()) return reply(404, { message: 'Demo unavailable.' });
    if (request.nextUrl.origin !== 'http://localhost:8000' || request.headers.get('origin') !== 'http://localhost:8000' ||
        request.method !== 'POST' || request.headers.get('content-type') !== 'application/json') return reply(403, { message: 'Local request required.' });
    const input = await jsonBounded(request.body, 16000);
    if (!record(input) || typeof input.action !== 'string') return reply(400, { message: 'Invalid demo action.' });
    initAdminApp();
    const allowed = (uid: string) => (process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).includes(uid);
    if (input.action === 'login') {
      if (Object.keys(input).some(key => !['action', 'idToken'].includes(key)) || typeof input.idToken !== 'string' || input.idToken.length > 12000) return reply(400, { message: 'Invalid login.' });
      const claims = await auth().verifyIdToken(input.idToken, true);
      if (!allowed(claims.uid) || !Number.isFinite(claims.auth_time) || Date.now() / 1000 - claims.auth_time > 300 || claims.auth_time > Date.now() / 1000 + 60) return reply(403, { message: 'A fresh authorized login is required.' });
      const session = await auth().createSessionCookie(input.idToken, { expiresIn: 3600000 });
      (await cookies()).set(cookieName, session, { httpOnly: true, secure: false, sameSite: 'strict', path: '/api/document-demo', maxAge: 3600 });
      return reply(200, { authenticated: true });
    }
    const withId = ['complete', 'extract', 'cancel'].includes(input.action) || (input.action === 'cleanup' && input.documentId !== undefined);
    if (!['setup', 'upload', 'status', 'complete', 'extract', 'cancel', 'cleanup'].includes(input.action) ||
        Object.keys(input).some(key => !['action', ...(withId ? ['documentId'] : [])].includes(key)) ||
        (withId && (typeof input.documentId !== 'string' || !documentIdPattern.test(input.documentId)))) return reply(400, { message: 'Invalid demo action.' });
    const session = (await cookies()).get(cookieName)?.value || (await cookies()).get(CONSTANTS.sessionCookieName)?.value;
    if (!session) return reply(401, { message: 'Sign in before preparing the demo.' });
    let claims;
    try { claims = await auth().verifySessionCookie(session, true); }
    catch { return reply(401, { message: 'Sign in again before preparing the demo.' }); }
    if (!allowed(claims.uid)) return reply(403, { message: 'Demo access denied.' });
    const key = process.env.DOCUMENT_DEMO_BRIDGE_KEY;
    if (!/^[a-f0-9]{64}$/.test(key || '')) return reply(503, { message: 'Local backend is not configured.' });
    const upstream = await fetch('http://127.0.0.1:4319/demo', { method: 'POST', redirect: 'error', cache: 'no-store',
      headers: { authorization: `Bearer ${session}`, origin: 'http://localhost:8000', 'x-demo-key': key!, 'content-type': 'application/json' },
      body: JSON.stringify(input), signal: AbortSignal.any([request.signal, AbortSignal.timeout(65000)]) });
    if (!upstream.ok) { await upstream.body?.cancel(); return reply(upstream.status === 409 ? 409 : 503, { message: 'Demo operation could not be confirmed. Refresh status before retrying.' }); }
    const raw = await jsonBounded(upstream.body, 131072);
    if (!record(raw)) throw new Error('Invalid response');
    if (input.action === 'cleanup') {
      if ((input.documentId !== undefined && raw.documentId !== input.documentId) || typeof raw.cleaned !== 'boolean') throw new Error('Invalid cleanup');
      if (raw.cleaned === false) {
        if (typeof raw.waitingUntil !== 'string' || !Number.isFinite(Date.parse(raw.waitingUntil))) throw new Error('Invalid cleanup time');
        return reply(200, { cleaned: false, waitingUntil: raw.waitingUntil });
      }
      if (raw.identityRemoved !== true || raw.spendingRecordsRetained !== true) throw new Error('Unconfirmed cleanup');
      return reply(200, { cleaned: true });
    }
    if (input.action === 'setup') {
      if (raw.database !== 'appalert_test' || typeof raw.appId !== 'string' || !appIdPattern.test(raw.appId) || typeof raw.tenantId !== 'string' || !appIdPattern.test(raw.tenantId)) throw new Error('Invalid scope');
      return reply(200, { appId: raw.appId, prepared: true });
    }
    if (input.action === 'status') {
      const documents = typeof raw.appId === 'string' && appIdPattern.test(raw.appId) && parseDocumentList(raw, raw.appId);
      if (!documents) throw new Error('Invalid list'); return reply(200, { documents });
    }
    if (input.action === 'upload') {
      if (typeof raw.appId !== 'string' || !appIdPattern.test(raw.appId)) throw new Error('Invalid scope');
      const metadata = { appId: raw.appId, filename: demoSample.filename, contentType: demoSample.contentType, sizeBytes: Buffer.byteLength(demoSample.text),
        sha256: createHash('sha256').update(demoSample.text).digest('hex') };
      const grant = parseUploadGrant(raw, metadata, { name: process.env.DOCUMENT_BUCKET_NAME || '', region: process.env.DOCUMENT_BUCKET_REGION || '', owner: process.env.DOCUMENT_BUCKET_OWNER || '' });
      if (!grant) throw new Error('Invalid upload grant'); return reply(200, grant);
    }
    if (input.action === 'extract') {
      if (raw.documentId !== input.documentId || !Number.isInteger(raw.chunked) || !Number.isInteger(raw.failed) ||
          (raw.chunked as number) < 0 || (raw.chunked as number) > 1 || (raw.failed as number) < 0 || (raw.failed as number) > 1) throw new Error('Invalid extraction result');
      return reply(200, { documentId: raw.documentId, chunked: raw.chunked, failed: raw.failed });
    }
    const ack = parseDocumentAck(raw, input.documentId as string);
    if (!ack) throw new Error('Invalid document acknowledgement'); return reply(200, ack);
  } catch { return reply(503, { message: 'Local demo is unavailable. Refresh status before retrying.' }); }
}
