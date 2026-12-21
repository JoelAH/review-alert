import { automaticIndexing, indexingScope } from '../jobs/indexing-policy';
import { z } from 'zod';
import { assertAIOwner, assertProviderReady, usageBudgetConfig, positiveInteger } from './config';
import { AIError } from './errors';
import { EMBEDDING_PROFILE } from '../ingestion/identity';

export function indexingEnabled(tenant:string,app:string) {
  if (automaticIndexing()) return !!indexingScope(tenant, app);
  return [tenant,app].every(id=>/^[a-f0-9]{24}$/.test(id)) &&
    (process.env.MCP_INDEX_APPS || '').split(',').includes(tenant+'/'+app);
}
export function embeddingConfig(actorUid: string,tenant='',app='') {
  if (process.env.AI_EMBEDDINGS_ENABLED !== 'true' || process.env.AI_REVIEW_JOBS_ENABLED !== 'true') throw new AIError('AI_DISABLED');
  const scope = indexingScope(tenant, app);
  if (scope && scope.uid !== actorUid) throw new AIError('AI_DISABLED');
  if(indexingEnabled(tenant,app)) assertProviderReady();
  else assertAIOwner(actorUid);
  positiveInteger('AI_EMBEDDING_MAX_DB_BYTES');
  return { ...usageBudgetConfig(), indexTokenLimit: scope?.tokens, model: EMBEDDING_PROFILE.model, pricing: 'embedding' as const };
}

// Small native adapter preserves response indices and actual usage. LangChain's
// embedDocuments returns vectors alone; we need billing settlement as well.
export async function invokeEmbeddings(texts: string[]) {
  if (!texts.length || texts.length > 32 || texts.some(t => !t || Buffer.byteLength(t, 'utf8') + 16 > 8000) ||
      texts.reduce((n, t) => n + Buffer.byteLength(t, 'utf8') + 16, 0) > 25000) throw new AIError('AI_INVALID_INPUT');
  let response: Response;
  try { response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: EMBEDDING_PROFILE.model, dimensions: EMBEDDING_PROFILE.dimensions, input: texts, encoding_format: 'float' }),
    signal: AbortSignal.timeout(15000),
  }); } catch { throw new AIError('AI_PROVIDER_FAILED'); }
  if (!response.ok) throw new AIError('AI_PROVIDER_FAILED');
  const schema = z.object({ data: z.array(z.object({ index: z.number().int().nonnegative(),
    embedding: z.array(z.number().finite()).length(EMBEDDING_PROFILE.dimensions) })).length(texts.length),
    usage: z.object({ total_tokens: z.number().int().nonnegative() }) });
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new AIError('AI_INVALID_OUTPUT'); }
  const parsed = schema.safeParse(payload);
  if (!parsed.success || new Set(parsed.data.data.map(x => x.index)).size !== texts.length ||
      parsed.data.data.some(x => x.index >= texts.length || !x.embedding.some(n => n !== 0))) throw new AIError('AI_INVALID_OUTPUT');
  return { vectors: parsed.data.data.sort((a, b) => a.index - b.index).map(x => x.embedding),
    usage: { inputTokens: parsed.data.usage.total_tokens, outputTokens: 0 } };
}
