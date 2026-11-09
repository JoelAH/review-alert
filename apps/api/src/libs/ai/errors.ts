export type AIErrorCode = 'AI_DISABLED' | 'AI_CONFIGURATION' | 'AI_INVALID_INPUT' |
  'AI_INVALID_OUTPUT' | 'AI_QUOTA_EXCEEDED' | 'AI_USAGE_UNAVAILABLE' | 'AI_PROVIDER_FAILED' | 'AI_TIME_BUDGET' | 'AI_PERSISTENCE_FAILED';

export class AIError extends Error {
  constructor(public readonly code: AIErrorCode) {
    super(code);
    this.name = 'AIError';
  }
}

// Never log SDK/parser errors: they can contain credentials, prompts, or output.
export function safeAIError(error: unknown): AIErrorCode {
  return error instanceof AIError ? error.code : 'AI_PROVIDER_FAILED';
}

export function analysisFailureStatus(code: AIErrorCode): 'deferred' | 'failed' {
  return ['AI_DISABLED', 'AI_QUOTA_EXCEEDED', 'AI_USAGE_UNAVAILABLE', 'AI_TIME_BUDGET'].includes(code) ? 'deferred' : 'failed';
}
