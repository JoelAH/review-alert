import { NextRequest } from 'next/server';
import { proxyDocuments } from '@/lib/documents/proxy';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 35;
const handler = async (request: NextRequest, context: { params: Promise<{ segments?: string[] }> }) => proxyDocuments(request, (await context.params).segments || []);
export { handler as GET, handler as POST, handler as DELETE };
