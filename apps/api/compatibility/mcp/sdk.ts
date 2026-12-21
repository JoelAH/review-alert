/** Synthetic spike only. No production Lambda imports this module. */
import { createMcpHandler, isLegacyRequest, McpServer, WebStandardStreamableHTTPServerTransport, type McpRequestContext } from '@modelcontextprotocol/server';
import { z } from 'zod';

export const FIXTURE_ENDPOINT = 'https://mcp.example.invalid/mcp';
export const FIXTURE_ISSUER = 'https://mcp.example.invalid/api/auth';
export const FIXTURE_METADATA = 'https://mcp.example.invalid/.well-known/oauth-protected-resource/mcp';

export function createFixtureMcp() {
  let instances = 0;
  const factory = (context: Pick<McpRequestContext, 'era'>) => {
    instances++;
    const server = new McpServer({ name: 'appreviewquest-compatibility-only', version: '0.0.1' }, {
      supportedProtocolVersions: context.era === 'legacy' ? ['2025-11-25', '2025-06-18', '2025-03-26'] : ['2026-07-28'],
    });
    server.registerTool('fixtureFeedback', {
      description: 'Return synthetic feedback; never accesses application data.',
      inputSchema: z.object({ topic: z.string().min(1).max(80) }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    }, async ({ topic }) => ({ content: [{ type: 'text', text: `Synthetic feedback about ${topic}` }] }));
    return server;
  };
  const modern = createMcpHandler(factory, { legacy: 'reject', responseMode: 'json', maxRequestBodySize: 64 * 1024 });
  return {
    instances: () => instances,
    close: () => modern.close(),
    async fetch(request: Request): Promise<Response> {
      // A deliberate literal fixture credential. This is NOT a production token verifier.
      if (request.headers.get('authorization') !== 'Bearer fixture-access-token') return Response.json({ error: 'Unauthorized' }, {
        status: 401, headers: { 'www-authenticate': `Bearer resource_metadata="${FIXTURE_METADATA}"` },
      });
      const authInfo = { token: 'fixture-access-token', clientId: 'fixture-client', scopes: ['feedback:read'], resource: new URL(FIXTURE_ENDPOINT) };
      if (!await isLegacyRequest(request, undefined, { maxRequestBodySize: 64 * 1024 })) return modern.fetch(request, { authInfo });
      // The convenience handler's JSON mode applies only to modern requests.
      // Use the SDK's documented composition seam to make legacy responses JSON too.
      const server = factory({ era: 'legacy' });
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      const abort = () => { void transport.close(); };
      request.signal.addEventListener('abort', abort, { once: true });
      try {
        await server.connect(transport);
        return await transport.handleRequest(request, { authInfo });
      } finally {
        request.signal.removeEventListener('abort', abort);
        await server.close();
      }
    },
  };
}
