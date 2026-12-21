/** HTTP boundary only. No route is registered and no credential verifier is supplied here. */
export interface GatewayMcpEvent {
  httpMethod: string;
  path: string;
  headers?: Record<string, string | undefined>;
  multiValueHeaders?: Record<string, string[] | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
}

export interface GatewayMcpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const REQUEST_LIMIT = 64 * 1024;
const RESPONSE_LIMIT = 256 * 1024;
const SAFE_HEADERS = new Set(['authorization', 'content-type', 'accept', 'mcp-protocol-version', 'mcp-session-id', 'mcp-method', 'mcp-name']);

function reply(statusCode: number, message: string, headers: Record<string, string> = {}): GatewayMcpResult {
  return { statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }, body: JSON.stringify({ error: message }) };
}

export function createGatewayMcpAdapter(options: {
  endpoint: string;
  resourceMetadataUrl: string;
  enabled?: boolean;
  allowedOrigins?: string[];
  timeoutMs?: number;
  /** Must perform delegated-token/grant verification; SDK authInfo alone does not authenticate. */
  serveAuthorized: (request: Request) => Promise<Response>;
}) {
  const endpoint = new URL(options.endpoint);
  const metadata = new URL(options.resourceMetadataUrl);
  for (const url of [endpoint, metadata]) {
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Canonical HTTPS URLs required');
  }
  const timeoutMs = options.timeoutMs ?? 20_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 20_000) throw new Error('Invalid MCP deadline');
  const origins = new Set(options.allowedOrigins ?? [endpoint.origin]);

  return async (event: GatewayMcpEvent): Promise<GatewayMcpResult> => {
    if (!options.enabled) return reply(404, 'Not found');
    if (event.path !== endpoint.pathname) return reply(404, 'Not found');
    const headers = new Headers();
    const seen = new Set<string>();
    let headerSize = 0;
    for (const [name, value] of Object.entries(event.headers ?? {})) {
      const key = name.toLowerCase();
      if (seen.has(key)) return reply(400, 'Ambiguous headers');
      seen.add(key);
      if (value === undefined) continue;
      headerSize += Buffer.byteLength(name + value);
      if (headerSize > 12_000 || /[\r\n]/.test(value)) return reply(400, 'Invalid headers');
      if (key === 'origin' && !origins.has(value)) return reply(403, 'Origin denied');
      if (SAFE_HEADERS.has(key)) {
        try { headers.set(key, value); } catch { return reply(400, 'Invalid headers'); }
      }
    }
    for (const [name, values] of Object.entries(event.multiValueHeaders ?? {})) {
      if (!values?.length) continue;
      const key = name.toLowerCase();
      if (values.length !== 1 || (seen.has(key) && values[0] !== Object.entries(event.headers ?? {}).find(([n]) => n.toLowerCase() === key)?.[1])) return reply(400, 'Ambiguous headers');
      if (!seen.has(key)) return reply(400, 'Invalid headers');
    }
    if (event.httpMethod !== 'POST') return reply(405, 'Method not allowed', { allow: 'POST' });
    if (!headers.get('authorization')?.match(/^Bearer [^\s,]+$/)) return reply(401, 'Unauthorized', {
      'www-authenticate': `Bearer resource_metadata="${metadata.href}"`,
    });
    if (headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(415, 'JSON required');
    const encoded = event.body ?? '';
    if (Buffer.byteLength(encoded) > REQUEST_LIMIT * 4 / 3 + 4) return reply(413, 'Request too large');
    if (event.isBase64Encoded && (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))) return reply(400, 'Invalid body encoding');
    const bytes = Buffer.from(encoded, event.isBase64Encoded ? 'base64' : 'utf8');
    if (bytes.length > REQUEST_LIMIT) return reply(413, 'Request too large');
    try { JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return reply(400, 'Invalid JSON'); }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<GatewayMcpResult>(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(reply(504, 'Request deadline exceeded')); }, timeoutMs);
    });
    const work = async (): Promise<GatewayMcpResult> => {
      try {
        // Never construct the public URL from Host or forwarded headers.
        const request = new Request(endpoint.href, { method: 'POST', headers, body: bytes, signal: controller.signal });
        const response = await options.serveAuthorized(request);
        const contentType = response.headers.get('content-type') ?? '';
        if (response.status !== 202 && response.status !== 204 && !contentType.startsWith('application/json')) {
          await response.body?.cancel();
          return reply(502, 'Unsupported response');
        }
        const reader = response.body?.getReader();
        const abortRead = () => { void reader?.cancel().catch(() => {}); };
        controller.signal.addEventListener('abort', abortRead, { once: true });
        const chunks: Buffer[] = [];
        let size = 0;
        try {
          while (reader) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > RESPONSE_LIMIT) { await reader.cancel(); return reply(502, 'Response too large'); }
            chunks.push(Buffer.from(value));
          }
        } finally {
          controller.signal.removeEventListener('abort', abortRead);
          reader?.releaseLock();
        }
        if (controller.signal.aborted) return reply(504, 'Request deadline exceeded');
        const result = reply(response.status, '');
        result.body = Buffer.concat(chunks).toString('utf8');
        for (const key of ['content-type', 'www-authenticate', 'allow', 'mcp-protocol-version']) {
          const value = response.headers.get(key);
          if (value) result.headers[key] = value;
        }
        return result;
      } catch { return reply(controller.signal.aborted ? 504 : 503, 'MCP unavailable'); }
    };
    try { return await Promise.race([work(), deadline]); } finally { clearTimeout(timer!); }
  };
}
