import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
import { initAdminApp } from '@/lib/firebase/admin.config';
import CONSTANTS from '@/lib/constants';
import { semanticSearchEnabled } from '@/lib/search/access';
import { parseSearchRequest, parseSearchResponse, searchErrorMessage } from '@/lib/search/contract';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 35;

async function boundedJson(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) throw new Error('Invalid body');
  const reader = body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('Payload too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

function reply(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store',
    ...(status === 429 ? { 'Retry-After': '60' } : {}) } });
}

export async function POST(request: NextRequest) {
  try {
    // Paid cookie-authenticated operations require an exact same-origin browser
    // request. Never trust a client-supplied Authorization or gateway key.
    if (request.headers.get('origin') !== request.nextUrl.origin) return reply(403, { message: 'Invalid request origin' });
    const session = (await cookies()).get(CONSTANTS.sessionCookieName)?.value;
    if (!session) return reply(401, { message: searchErrorMessage(401) });
    initAdminApp();
    let uid: string;
    try { uid = (await auth().verifySessionCookie(session, true)).uid; }
    catch { return reply(401, { message: searchErrorMessage(401) }); }
    if (!semanticSearchEnabled(uid)) return reply(503, { message: searchErrorMessage(503) });
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(400, { message: searchErrorMessage(400) });
    }
    let input: unknown;
    try { input = await boundedJson(request.body, 8192); }
    catch { return reply(400, { message: searchErrorMessage(400) }); }
    const parsed = parseSearchRequest(input);
    if (!parsed) return reply(400, { message: searchErrorMessage(400) });
    if (!process.env.REVIEW_API_URL || !process.env.BACKEND_API_KEY) throw new Error('Configuration unavailable');
    const backend = new URL(process.env.REVIEW_API_URL);
    const localDev = process.env.NODE_ENV === 'development' && ['localhost', '127.0.0.1', '[::1]'].includes(backend.hostname);
    if ((backend.protocol !== 'https:' && !(backend.protocol === 'http:' && localDev)) || backend.username || backend.password ||
        backend.search || backend.hash) throw new Error('Invalid backend configuration');
    backend.pathname = `${backend.pathname.replace(/\/$/, '')}/search-reviews`;
    const upstream = await fetch(backend.toString(), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}`,
        'x-api-key': process.env.BACKEND_API_KEY }, body: JSON.stringify(parsed), cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(29000)]),
    });
    if (!upstream.ok) {
      // No upstream body/header forwarding: failures can contain internal data.
      const status = [400, 401, 403, 413, 429].includes(upstream.status) ? upstream.status : 503;
      await upstream.body?.cancel();
      return reply(status, { message: searchErrorMessage(status) });
    }
    const result = parseSearchResponse(await boundedJson(upstream.body, 524288), parsed.appIds);
    if (!result) throw new Error('Invalid search response');
    return reply(200, result);
  } catch {
    // Do not log the fetch/parser error: it may contain credentials or content.
    console.warn('semantic_search_proxy_failed');
    return reply(503, { message: searchErrorMessage(503) });
  }
}
