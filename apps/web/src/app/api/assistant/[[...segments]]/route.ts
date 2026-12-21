import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
import { initAdminApp } from '@/lib/firebase/admin.config';
import CONSTANTS from '@/lib/constants';
import { parseAssistantRun } from '@/lib/assistant/contract';
import { record, appIdPattern, documentIdPattern } from '@/lib/documents/contract';

const response = (status: number, value: unknown) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
async function bounded(stream: ReadableStream<Uint8Array> | null, max: number) {
  if (!stream) throw new Error('Missing body'); const reader = stream.getReader(); let size = 0; const chunks: Uint8Array[] = [];
  try { while (true) { const item = await reader.read(); if (item.done) break; size += item.value.byteLength;
    if (size > max) { await reader.cancel(); throw new Error('Too large'); } chunks.push(item.value); } }
  finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function proxy(request: NextRequest, context: { params: Promise<{ segments?: string[] }> }) {
  try {
    if (request.method !== 'GET' && request.headers.get('origin') !== request.nextUrl.origin) return response(403, { message: 'Request denied.' });
    const session = (await cookies()).get(CONSTANTS.sessionCookieName)?.value;
    if (!session) return response(401, { message: 'Sign in to ask your reviews.' });
    initAdminApp(); let uid: string;
    try { uid = (await auth().verifySessionCookie(session, true)).uid; } catch { return response(401, { message: 'Sign in again.' }); }
    if (process.env.AI_ASSISTANT_ENABLED !== 'true' || !(process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).includes(uid)) return response(503, { message: 'Assistant is not enabled for this account.' });
    const segments = (await context.params).segments || [];
    if (request.nextUrl.search || segments[0] !== 'runs' || !((request.method === 'POST' && segments.length === 1) ||
        (request.method === 'GET' && segments.length === 2 && /^[a-f0-9]{64}$/.test(segments[1])))) return response(404, { message: 'Unknown assistant operation.' });
    let input: Record<string, any> | undefined;
    if (request.method === 'POST') {
      const raw = await bounded(request.body, 8192);
      if (!record(raw) || Object.keys(raw).some(key => !['requestId', 'appIds', 'question', 'mode', 'includeDocuments', 'filters'].includes(key)) ||
          !documentIdPattern.test(raw.requestId) || !Array.isArray(raw.appIds) || !raw.appIds.length || raw.appIds.length > 5 || raw.appIds.some(id => !appIdPattern.test(id)) ||
          typeof raw.question !== 'string' || !raw.question.trim() || raw.question.length > 1000 || !['investigate', 'statistics'].includes(raw.mode) || typeof raw.includeDocuments !== 'boolean') return response(400, { message: 'Invalid question or application.' });
      input = raw;
    }
    const url = new URL(process.env.REVIEW_API_URL || '');
    const local = process.env.NODE_ENV === 'development' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash || !process.env.BACKEND_API_KEY) throw new Error('Invalid backend');
    url.pathname = `${url.pathname.replace(/\/$/, '')}/assistant/${segments.join('/')}`;
    const upstream = await fetch(url, { method: request.method, cache: 'no-store', redirect: 'error',
      headers: { authorization: `Bearer ${session}`, 'x-api-key': process.env.BACKEND_API_KEY!, ...(input ? { 'content-type': 'application/json' } : {}) },
      ...(input ? { body: JSON.stringify(input) } : {}), signal: AbortSignal.any([request.signal, AbortSignal.timeout(12000)]) });
    if (!upstream.ok) { await upstream.body?.cancel(); return response([400, 401, 403, 404, 409, 429].includes(upstream.status) ? upstream.status : 503, { message: 'Assistant request failed. Retry the same question after checking status.' }); }
    const result = parseAssistantRun(await bounded(upstream.body, 131072), input?.appIds);
    if (!result) throw new Error('Invalid assistant result');
    return response(upstream.status === 202 ? 202 : 200, result);
  } catch { return response(503, { message: 'Assistant is unavailable. Check your existing run before submitting again.' }); }
}
export const POST = proxy;
export const GET = proxy;
