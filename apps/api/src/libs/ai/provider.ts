import { ChatOpenAI } from '@langchain/openai';
import { AIMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { ClassificationResponseSchema } from './classification-schema';
import type { ClassificationConfig } from './config';
import type { ModelUsage } from './usage';

export type ClassificationMessages = { role: 'system' | 'user'; content: string }[];

export async function invokeClassification(messages: ClassificationMessages, config: ClassificationConfig) {
  const model = new ChatOpenAI({
    model: config.model,
    useResponsesApi: true,
    reasoning: { effort: 'none' },
    maxTokens: config.maxOutputTokens,
    timeout: config.timeoutMs,
    maxRetries: 0, // One retry layer, explicitly budgeted by classifyReviews.
    modelKwargs: { store: false, service_tier: 'default' },
  });
  const structured = model.withStructuredOutput(ClassificationResponseSchema, {
    name: 'review_classifications', method: 'jsonSchema', strict: true, includeRaw: true,
  });
  const result = await structured.invoke(messages, { signal: AbortSignal.timeout(config.timeoutMs) });
  const reported = AIMessage.isInstance(result.raw) ? result.raw.usage_metadata : undefined;
  const parsedUsage = z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() }).safeParse(reported);
  const usage: ModelUsage | undefined = parsedUsage.success
    ? { inputTokens: parsedUsage.data.input_tokens, outputTokens: parsedUsage.data.output_tokens } : undefined;
  return { parsed: result.parsed, usage };
}
