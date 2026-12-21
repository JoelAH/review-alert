import { embeddingConfig, invokeEmbeddings } from '../embeddings';
let original: NodeJS.ProcessEnv;
beforeEach(() => { original = { ...process.env }; });
afterEach(() => { process.env = original; });
const response = (data: any) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
it('requires both opt-in flags, an owner allowlist, and shared monthly budgets', () => {
  expect(() => embeddingConfig('firebase-owner')).toThrow('AI_DISABLED');
  process.env.AI_REVIEW_JOBS_ENABLED = 'true'; process.env.AI_EMBEDDINGS_ENABLED = 'true';
  process.env.AI_EMBEDDING_MAX_DB_BYTES = '536870912';
  expect(embeddingConfig('firebase-owner')).toMatchObject({ model: 'text-embedding-3-small', pricing: 'embedding' });
  expect(() => embeddingConfig('another-user')).toThrow('AI_DISABLED');
  process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT = '0';
  expect(() => embeddingConfig('firebase-owner')).toThrow('AI_CONFIGURATION');
});
it('requests 512 dimensions, handles reordered response indices, and reports actual input usage', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(response({ data: [
    { index: 1, embedding: Array(512).fill(0.2) }, { index: 0, embedding: Array(512).fill(0.1) },
  ], usage: { total_tokens: 12 } }));
  const result = await invokeEmbeddings(['Login crash.', 'Pricing concern.']);
  expect(result.vectors[0][0]).toBe(0.1); expect(result.vectors[1][0]).toBe(0.2);
  expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 0 });
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/embeddings');
  expect(JSON.parse(init.body)).toEqual({ model: 'text-embedding-3-small', dimensions: 512,
    input: ['Login crash.', 'Pricing concern.'], encoding_format: 'float' });
  expect(init.signal).toBeInstanceOf(AbortSignal);
});
it.each([
  [{ index: 0, embedding: Array(384).fill(0.1) }], [{ index: 1, embedding: Array(512).fill(0.1) }],
  [{ index: 0, embedding: Array(512).fill(0) }], [],
].map(data => ({ data })))('rejects malformed or unmatchable vectors', async ({ data }) => {
  (global.fetch as jest.Mock).mockResolvedValue(response({ data, usage: { total_tokens: 1 } }));
  await expect(invokeEmbeddings(['Synthetic review.'])).rejects.toThrow('AI_INVALID_OUTPUT');
});
it('does not retry an ambiguous provider failure', async () => {
  (global.fetch as jest.Mock).mockRejectedValue(new Error('secret upstream response'));
  await expect(invokeEmbeddings(['Synthetic review.'])).rejects.toThrow();
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
it.each([[], Array(33).fill('review'), Array(4).fill('x'.repeat(7000)), ['x'.repeat(8000)]].map(texts => ({ texts })))('rejects oversized batches before HTTP', async ({ texts }) => {
  await expect(invokeEmbeddings(texts)).rejects.toThrow('AI_INVALID_INPUT');
  expect(global.fetch).not.toHaveBeenCalled();
});
