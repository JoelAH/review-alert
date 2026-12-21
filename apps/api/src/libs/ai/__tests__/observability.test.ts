import { observeClassification, observeModelOperation } from '../observability';
import { classificationConfig } from '../config';
import { AIError } from '../errors';
import { AIRunModel } from '../../models/ai-run';
import { DOCUMENT_EMBEDDING_PROFILE, DOCUMENT_PROFILE_ID } from '../../ingestion/identity';

const context = { tenantId: '507f1f77bcf86cd799439011', actorUid: 'firebase-owner', appIds: ['507f1f77bcf86cd799439012'] };
const requestBody = (body: string | Uint8Array) => JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body));
let original: NodeJS.ProcessEnv;
beforeEach(() => {
  original = { ...process.env };
  process.env.AI_TRACE_EXPORT_ENABLED = 'true';
  process.env.AI_TRACE_ENVIRONMENT = 'development';
  process.env.AI_TRACE_HASH_KEY = 'a-separate-test-hmac-secret-at-least-32-characters';
  process.env.LANGSMITH_API_KEY = 'test-langsmith-secret';
  process.env.AI_TRACE_SAMPLE_RATE = '1';
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(AIRunModel, 'updateOne').mockResolvedValue({} as any);
});
afterEach(() => { process.env = original; });

it('traces document chunks with the document profile and stores no document content or vectors', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('{}', { status: 200 }));
  await observeModelOperation(context, 2, { model: 'text-embedding-3-small' }, attempt => attempt(1, 0, async () => ({
    privateDocumentText: 'secret uploaded release notes', vectors: [[0.123456789]], usage: { inputTokens: 20, outputTokens: 0 },
  })), 'document.embedding');
  const body = requestBody((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(body.post[0]).toMatchObject({ name: 'document.embedding', extra: { metadata: {
    chunk_count: 2, embedding_profile: DOCUMENT_PROFILE_ID, prompt_version: DOCUMENT_EMBEDDING_PROFILE.pipelineVersion,
  } } });
  const record = (AIRunModel.updateOne as jest.Mock).mock.calls[0][1].$setOnInsert;
  expect(record).toMatchObject({ operation: 'document.embedding', reviewCount: 0, chunkCount: 2, inputTokens: 20,
    promptVersion: DOCUMENT_EMBEDDING_PROFILE.pipelineVersion });
  expect(new AIRunModel({ _id: 'execution-id', ...record }).validateSync()).toBeUndefined();
  expect(JSON.stringify({ body, record })).not.toContain('secret uploaded');
  expect(JSON.stringify(body)).not.toContain('0.123456789');
});

it('traces search embeddings with the embedding rate and query counts, without query content', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('{}', { status: 200 }));
  await observeModelOperation(context, 1, { model: 'text-embedding-3-small' }, attempt =>
    attempt(1, 0, async () => ({ usage: { inputTokens: 10, outputTokens: 0 } })), 'search.embedding');
  const body = requestBody((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(body.post[0]).toMatchObject({ name: 'search.embedding', extra: { metadata: { query_count: 1 } } });
  expect(body.post[1]).toMatchObject({ run_type: 'embedding', extra: { metadata: {
    usage_metadata: { input_tokens: 10 },
  } } });
  expect(body.post[1].extra.metadata.usage_metadata.total_cost).toBeCloseTo(0.0000002, 12);
  expect((AIRunModel.updateOne as jest.Mock).mock.calls[0][1].$setOnInsert).toMatchObject({
    operation: 'search.embedding', reviewCount: 0, schemaVersion: 'embedding-response-v1',
  });
});

it('sends a completed parent and model span through the actual SDK in one awaited request, without content or identity', async () => {
  let complete!: () => void;
  const sent = new Promise<void>(r => { complete = r; });
  let finish!: (value: Response) => void;
  (global.fetch as jest.Mock).mockImplementation(() => { complete(); return new Promise<Response>(r => { finish = r; }); });
  let returned = false;
  const run = observeClassification(context, 1, classificationConfig(context.actorUid), attempt =>
    attempt(1, 0, async () => ({ parsed: { summary: 'secret-review-text person@example.com' }, usage: { inputTokens: 100, outputTokens: 20 } }))
  ).then(result => { returned = true; return result; });
  await sent;
  expect(returned).toBe(false); // Lambda cannot return before this upload settles.
  finish(new Response('{}', { status: 200 }));
  await expect(run).resolves.toMatchObject({ parsed: { summary: expect.any(String) } });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [filter, update] = (AIRunModel.updateOne as jest.Mock).mock.calls[0];
  expect(filter).toMatchObject({ tenantId: context.tenantId });
  expect(update.$setOnInsert).toMatchObject({ status: 'completed', attempts: 1, inputTokens: 100, outputTokens: 20 });
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(String(url)).toBe('https://api.smith.langchain.com/runs/batch');
  const body = requestBody(init.body);
  expect(body.post).toHaveLength(2);
  const [root, child] = body.post;
  expect(filter._id).toBe(root.id);
  expect(root.session_name).toBe('appreviewquest-development');
  expect(child.parent_run_id).toBe(root.id);
  expect(child.trace_id).toBe(root.id);
  expect(child.extra.metadata.usage_metadata.total_tokens).toBe(120);
  expect(child.extra.metadata.ls_provider).toBe('openai');
  expect(child.extra.metadata.ls_model_name).toBe('gpt-6-luna');
  expect(root.extra.metadata.tenant_ref).toMatch(/^[a-f\d]{64}$/);
  expect(root.extra.metadata.unknown_usage_attempts).toBe(0);
  expect(root.extra.metadata.estimated_known_cost_usd).toBeCloseTo(0.00002);
  for (const span of body.post) { expect(span.inputs).toEqual({}); expect(span.outputs).toEqual({}); }
  const serialized = JSON.stringify(body);
  for (const secret of [context.tenantId, context.actorUid, context.appIds[0], 'secret-review-text', 'person@example.com', process.env.AI_TRACE_HASH_KEY, process.env.LANGSMITH_API_KEY]) {
    expect(serialized).not.toContain(secret);
  }
});

it('retains safe failure codes and unknown usage on retry attempts without exporting provider error text', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('{}', { status: 200 }));
  await expect(observeClassification(context, 1, classificationConfig(context.actorUid), async attempt => {
    try { await attempt(1, 0, async () => { throw new Error('Bearer secret-provider-value person@example.com'); }); } catch { /* simulated retry */ }
    await attempt(1, 1, async () => ({ usage: { inputTokens: 10, outputTokens: 2 } }));
    throw new AIError('AI_INVALID_OUTPUT');
  })).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' });
  const body = requestBody((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(body.post[0].error).toBe('AI_INVALID_OUTPUT');
  expect(body.post[0].extra.metadata.attempts).toBe(2);
  expect(body.post[0].extra.metadata.unknown_usage_attempts).toBe(1);
  expect((AIRunModel.updateOne as jest.Mock).mock.calls[0][1].$setOnInsert).toMatchObject({
    status: 'failed', errorCode: 'AI_INVALID_OUTPUT', attempts: 2, retries: 1, unknownUsageAttempts: 1,
  });
  expect(body.post[1].error).toBe('AI_PROVIDER_FAILED');
  expect(body.post[2].extra.metadata.retry).toBe(1);
  expect(JSON.stringify(body)).not.toContain('secret-provider-value');
});

it.each(['off', 'sample', 'config', 'deadline'])('skips network when %s but retains a local audit event', async reason => {
  if (reason === 'off') process.env.AI_TRACE_EXPORT_ENABLED = 'false';
  if (reason === 'sample') process.env.AI_TRACE_SAMPLE_RATE = '0';
  if (reason === 'config') process.env.AI_TRACE_HASH_KEY = '';
  const ctx = { ...context, ...(reason === 'deadline' ? { deadlineAt: Date.now() + 500 } : {}) };
  const result = await observeClassification(ctx, 1, classificationConfig(ctx.actorUid), async () => 'preserved');
  expect(result).toBe('preserved');
  expect(global.fetch).not.toHaveBeenCalled();
  // Trace sampling/export policy never samples database history.
  if (reason !== 'deadline') expect(AIRunModel.updateOne).toHaveBeenCalledTimes(1);
  expect(console.info).toHaveBeenCalledWith('ai_classification', expect.objectContaining({ review_count: 1 }));
});

it('does not retry a trace outage or break classification, and logs no remote errors', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('secret-provider-reply', { status: 503 }));
  await expect(observeClassification(context, 1, classificationConfig(context.actorUid), async () => 42)).resolves.toBe(42);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(console.warn).toHaveBeenCalledWith('ai_trace_export_failed', { execution_id: expect.any(String) });
  expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('secret-provider-reply');
});

it('uses a separate production project and approved EU endpoint', async () => {
  process.env.AI_TRACE_ENVIRONMENT = 'production'; process.env.AI_TRACE_REGION = 'eu';
  (global.fetch as jest.Mock).mockResolvedValue(new Response('{}', { status: 200 }));
  await observeClassification(context, 1, classificationConfig(context.actorUid), async () => true);
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(String(url)).toBe('https://eu.api.smith.langchain.com/runs/batch');
  expect(requestBody(init.body).post[0].session_name).toBe('appreviewquest-production');
});

it('preserves results and errors when history storage is unavailable', async () => {
  process.env.AI_TRACE_EXPORT_ENABLED = 'false';
  (AIRunModel.updateOne as jest.Mock).mockRejectedValue(new Error('mongodb://secret-credentials'));
  await expect(observeClassification(context, 1, classificationConfig(context.actorUid), async () => 42)).resolves.toBe(42);
  await expect(observeClassification(context, 1, classificationConfig(context.actorUid), async () => {
    throw new AIError('AI_QUOTA_EXCEEDED');
  })).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
  expect(console.warn).toHaveBeenCalledWith('ai_run_history_failed', { execution_id: expect.any(String) });
  expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('secret-credentials');
});

it('traces embeddings with the embedding profile, correct rate, and no input text', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('{}', { status: 200 }));
  await observeModelOperation(context, 1, { model: 'text-embedding-3-small' }, attempt =>
    attempt(1, 0, async () => ({ usage: { inputTokens: 100, outputTokens: 0 } })), 'review.embedding');
  const body = requestBody((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(body.post[0].name).toBe('review.embedding');
  expect(body.post[1].run_type).toBe('embedding');
  expect(body.post[0].extra.metadata.estimated_known_cost_usd).toBeCloseTo(0.000002);
  expect(body.post[0].extra.metadata.embedding_profile).toMatch(/^[a-f\d]{64}$/);
  expect((AIRunModel.updateOne as jest.Mock).mock.calls[0][1].$setOnInsert).toMatchObject({ operation: 'review.embedding',
    promptVersion: 'review-redacted-nfc-v1', schemaVersion: 'embedding-response-v1' });
});
