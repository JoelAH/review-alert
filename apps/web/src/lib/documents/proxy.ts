import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { auth } from 'firebase-admin';
import { initAdminApp } from '@/lib/firebase/admin.config';
import CONSTANTS from '@/lib/constants';
import { documentsUIEnabled, documentPermissions } from './access';
import { appIdPattern, documentIdPattern, record, parseUploadRequest, parseUploadGrant, parseProcessingRequest,
  parseDocumentList, parseDocumentAck, parseDocumentSearchRequest, parseDocumentSearch, documentError } from './contract';

async function boundedJson(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) throw new Error('Missing JSON');
  const reader = body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const item = await reader.read(); if (item.done) break;
      size += item.value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('Payload too large'); }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
const reply = (status: number, data: unknown) => NextResponse.json(data, { status,
  headers: { 'Cache-Control': 'no-store', ...(status === 429 ? { 'Retry-After': '60' } : {}) } });
const failure = (status: number) => reply(status, { message: documentError(status) });

export async function proxyDocuments(request: NextRequest, segments: string[] = []) {
  try {
    const origin = request.headers.get('origin');
    if ((request.method !== 'GET' || origin !== null) && origin !== request.nextUrl.origin) return failure(403);
    const session = (await cookies()).get(CONSTANTS.sessionCookieName)?.value;
    if (!session) return failure(401);
    initAdminApp(); let uid: string;
    try { uid = (await auth().verifySessionCookie(session, true)).uid; } catch { return failure(401); }
    if (!documentsUIEnabled(uid)) return failure(503);
    const permissions = documentPermissions(), id = segments[0];
    let action: 'list' | 'start' | 'complete' | 'process' | 'delete' | 'search';
    if (!segments.length && request.method === 'GET') action = 'list';
    else if (!segments.length && request.method === 'POST') action = 'start';
    else if (segments.length === 1 && id === 'search' && request.method === 'POST') action = 'search';
    else if (segments.length === 1 && documentIdPattern.test(id) && request.method === 'DELETE') action = 'delete';
    else if (segments.length === 2 && documentIdPattern.test(id) && request.method === 'POST' && ['complete', 'process'].includes(segments[1])) action = segments[1] as 'complete' | 'process';
    else return reply(404, { message: 'Unknown document operation.' });
    if (((action === 'start' || action === 'complete') && !permissions.upload) || (action === 'search' && !permissions.search) ||
        (action === 'process' && !permissions.recovery)) return failure(503);
    let input: any, bucket: { name: string; region: string; owner: string } | undefined;
    const appId = request.nextUrl.searchParams.get('appId') || '';
    if (action === 'list') {
      if (!appIdPattern.test(appId) || Array.from(request.nextUrl.searchParams.keys()).some(k => k !== 'appId') || request.nextUrl.searchParams.getAll('appId').length !== 1) return failure(400);
    } else {
      if (request.nextUrl.search) return failure(400);
      if (request.method === 'DELETE') { if (request.body) return failure(400); }
      else {
        if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return failure(400);
        let body: unknown;
        try { body = await boundedJson(request.body, action === 'search' ? 8192 : 4096); } catch { return failure(400); }
        input = action === 'start' ? parseUploadRequest(body) : action === 'process' ? parseProcessingRequest(body)
          : action === 'search' ? parseDocumentSearchRequest(body) : record(body) && !Object.keys(body).length ? {} : null;
        if (!input) return failure(400);
      }
    }
    if (action === 'start') {
      bucket = { name: process.env.DOCUMENT_BUCKET_NAME || '', region: process.env.DOCUMENT_BUCKET_REGION || '', owner: process.env.DOCUMENT_BUCKET_OWNER || '' };
      if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket.name) || bucket.name.includes('deployment') ||
          !/^[a-z]{2}(?:-gov)?-[a-z]+-\d$/.test(bucket.region) || !/^\d{12}$/.test(bucket.owner)) return failure(503);
    }
    if (!process.env.REVIEW_API_URL || !process.env.BACKEND_API_KEY) return failure(503);
    const backend = new URL(process.env.REVIEW_API_URL), local = process.env.NODE_ENV === 'development' && ['localhost', '127.0.0.1', '[::1]'].includes(backend.hostname);
    if ((backend.protocol !== 'https:' && !(local && backend.protocol === 'http:')) || backend.username || backend.password || backend.search || backend.hash) return failure(503);
    const path = action === 'search' ? 'search-documents' : !segments.length ? 'documents' : `documents/${id}${action === 'delete' ? '' : `/${action}`}`;
    backend.pathname = `${backend.pathname.replace(/\/$/, '')}/${path}`;
    if (action === 'list') backend.searchParams.set('appId', appId);
    const upstream = await fetch(backend, { method: request.method, cache: 'no-store', redirect: 'error',
      headers: { Authorization: `Bearer ${session}`, 'x-api-key': process.env.BACKEND_API_KEY, ...(input ? { 'Content-Type': 'application/json' } : {}) },
      ...(input ? { body: JSON.stringify(input) } : {}), signal: AbortSignal.any([request.signal, AbortSignal.timeout(29000)]),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return failure([400, 401, 403, 409, 410, 413, 429].includes(upstream.status) ? upstream.status : 503);
    }
    const raw = await boundedJson(upstream.body, 131072);
    const result = action === 'list' ? ((docs => docs && { documents: docs })(parseDocumentList(raw, appId)))
      : action === 'start' ? parseUploadGrant(raw, input, bucket)
      : action === 'search' ? parseDocumentSearch(raw, input.appIds) : parseDocumentAck(raw, id, action === 'process' ? input : undefined);
    if (!result) return failure(503);
    return reply(200, result);
  } catch {
    console.warn('document_proxy_failed'); // No URLs, SDK errors, credentials or document content.
    return failure(503);
  }
}
