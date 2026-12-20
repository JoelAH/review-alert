import { createHmac, randomUUID } from 'node:crypto';
import { Client } from 'langsmith';
import type { RunCreate } from 'langsmith/schemas';
import type { AIContext } from './classification-schema';
import type { ClassificationConfig } from './config';
import type { ModelUsage } from './usage';
import { safeAIError, AIErrorCode, AIError } from './errors';
import { CLASSIFICATION_PROMPT_VERSION, CLASSIFICATION_SCHEMA_VERSION } from './versions';
import { saveClassificationRun } from './run-history';
import { EMBEDDING_PROFILE, PROFILE_ID, DOCUMENT_EMBEDDING_PROFILE, DOCUMENT_PROFILE_ID } from '../ingestion/identity';

type AttemptResult = { usage?: ModelUsage };
const dotted = (time: number, id: string) => new Date(time).toISOString().replace(/[-:.]/g, '') + id;

// No messages, review IDs, summaries, raw errors, or arbitrary metadata enter this API.
// Manual instrumentation deliberately leaves automatic LangChain tracing disabled.
export async function observeModelOperation<T>(context: AIContext, count: number, config: Pick<ClassificationConfig, 'model'>,
  work: (attempt: <R extends AttemptResult>(batchCount: number, retry: number, call: () => Promise<R>) => Promise<R>) => Promise<T>,
  operation: 'review.classification' | 'review.embedding' | 'search.embedding' | 'document.embedding' | 'assistant.answer' = 'review.classification') {
  const id = randomUUID();
  const start = Date.now();
  const order = dotted(start, id);
  const children: RunCreate[] = [];
  let inputTokens = 0, outputTokens = 0, unknownUsageAttempts = 0;
  let errorCode: AIErrorCode | undefined;
  const isEmbedding = operation.endsWith('.embedding');
  const isAssistant = operation === 'assistant.answer';
  const profile = operation === 'document.embedding' ? DOCUMENT_EMBEDDING_PROFILE : EMBEDDING_PROFILE;
  const inputRate = isEmbedding ? 0.02 : 0.10;
  const outputRate = isEmbedding ? 0 : 0.50;
  const base = { model: config.model, ls_provider: 'openai', ls_model_name: config.model,
    prompt_version: isEmbedding ? profile.pipelineVersion : isAssistant ? 'assistant-answer-v1' : CLASSIFICATION_PROMPT_VERSION,
    schema_version: isEmbedding ? 'embedding-response-v1' : isAssistant ? 'grounded-answer-v1' : CLASSIFICATION_SCHEMA_VERSION,
    ...(isEmbedding ? { embedding_profile: operation === 'document.embedding' ? DOCUMENT_PROFILE_ID : PROFILE_ID } : {}) };
  const attempt = async <R extends AttemptResult>(batchCount: number, retry: number, call: () => Promise<R>): Promise<R> => {
    const attemptId = randomUUID();
    const at = Date.now();
    let usage: ModelUsage | undefined;
    let code: string | undefined;
    try {
      const response = await call();
      usage = response.usage;
      return response;
    } catch (error) {
      code = safeAIError(error);
      throw error;
    } finally {
      if (usage) { inputTokens += usage.inputTokens; outputTokens += usage.outputTokens; }
      else unknownUsageAttempts++;
      children.push({ id: attemptId, trace_id: id, parent_run_id: id, dotted_order: `${order}.${dotted(at, attemptId)}`,
        name: isEmbedding ? 'embedding.model_attempt' : isAssistant ? 'assistant.model_attempt' : 'classification.model_attempt', run_type: isEmbedding ? 'embedding' : 'llm', start_time: at, end_time: Date.now(),
        inputs: {}, outputs: {}, ...(code ? { error: code } : {}),
        extra: { metadata: { ...base, batch_count: batchCount, retry, usage_known: !!usage,
          ...(usage ? { usage_metadata: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens,
            total_tokens: usage.inputTokens + usage.outputTokens,
            input_cost: usage.inputTokens * inputRate / 1000000, output_cost: usage.outputTokens * outputRate / 1000000,
            total_cost: (usage.inputTokens * inputRate + usage.outputTokens * outputRate) / 1000000 } } : {}) } } });
    }
  };
  try { return await work(attempt); }
  catch (error) {
    errorCode = safeAIError(error);
    if (error instanceof AIError) error.providerAttempts = children.length;
    throw error;
  }
  finally {
    const completedAt = Date.now();
    const metadata = { ...base, execution_id: id,
      ...(isAssistant ? { evidence_count: count } : operation === 'search.embedding' ? { query_count: count } : operation === 'document.embedding' ? { chunk_count: count } : { review_count: count }), attempts: children.length,
      latency_ms: completedAt - start, input_tokens: inputTokens, output_tokens: outputTokens,
      unknown_usage_attempts: unknownUsageAttempts,
      estimated_known_cost_usd: (inputTokens * inputRate + outputTokens * outputRate) / 1000000,
      ...(errorCode ? { error_code: errorCode } : {}) };
    // Always retain safe operational evidence in the existing Lambda log stream.
    console.info(isEmbedding ? 'ai_embedding' : isAssistant ? 'ai_assistant' : 'ai_classification', metadata);
    await saveClassificationRun({ executionId: id, tenantId: context.tenantId, model: config.model, operation,
      reviewCount: ['search.embedding', 'document.embedding', 'assistant.answer'].includes(operation) ? 0 : count,
      ...(operation === 'document.embedding' ? { chunkCount: count } : {}), attempts: children.length,
      retries: children.filter(child => child.extra?.metadata?.retry > 0).length,
      inputTokens, outputTokens, unknownUsageAttempts,
      estimatedKnownCostUsd: metadata.estimated_known_cost_usd, errorCode,
      startedAt: start, completedAt, deadlineAt: context.deadlineAt });
    try {
      if (process.env.AI_TRACE_EXPORT_ENABLED === 'true') {
        const env = process.env.AI_TRACE_ENVIRONMENT;
        const salt = process.env.AI_TRACE_HASH_KEY;
        const rate = Number(process.env.AI_TRACE_SAMPLE_RATE ?? '0.1');
        const region = process.env.AI_TRACE_REGION || 'us';
        if (!['development', 'production'].includes(env || '') || !salt || salt.length < 32 ||
            !process.env.LANGSMITH_API_KEY || !Number.isFinite(rate) || rate < 0 || rate > 1 || !['us', 'eu'].includes(region)) {
          console.warn('ai_trace_export_skipped', { reason: 'configuration' });
        } else if (Math.random() < rate) {
          // Avoid spending the last moments of a Lambda request on telemetry.
          if (context.deadlineAt && Date.now() + 2000 > context.deadlineAt) {
            console.warn('ai_trace_export_skipped', { reason: 'deadline' });
          } else {
            const client = new Client({ apiKey: process.env.LANGSMITH_API_KEY,
              apiUrl: region === 'eu' ? 'https://eu.api.smith.langchain.com' : 'https://api.smith.langchain.com',
              workspaceId: process.env.LANGSMITH_WORKSPACE_ID || undefined,
              hideInputs: true, hideOutputs: true, omitTracedRuntimeInfo: true,
              timeout_ms: 1000, callerOptions: { maxRetries: 0 }, autoBatchTracing: false,
              tracingSamplingRate: 1, debug: false,
            });
            const tenantRef = createHmac('sha256', salt).update(context.tenantId).digest('hex');
            const project = `appreviewquest-${env}`;
            const root: RunCreate = { id, trace_id: id, dotted_order: order, name: operation,
              run_type: 'chain', start_time: start, end_time: Date.now(), inputs: {}, outputs: {},
              session_name: project, ...(errorCode ? { error: errorCode } : {}),
              extra: { metadata: { ...metadata, tenant_ref: tenantRef, environment: env } } };
            // One awaited SDK request: no background trace queue survives Lambda return.
            await client.batchIngestRuns({ runCreates: [root, ...children.map(child => ({ ...child, session_name: project }))] });
            console.info('ai_trace_exported', { execution_id: id, spans: children.length + 1 });
          }
        }
      }
    } catch {
      // Never log the SDK error; it can contain headers or a remote response body.
      console.warn('ai_trace_export_failed', { execution_id: id });
    }
  }
}

export const observeClassification = observeModelOperation;

