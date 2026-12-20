import { handlerPath } from '@libs/handler-resolver';
export default {
  handler: `${handlerPath(__dirname)}/handler.main`, timeout: 28,
  role: { 'Fn::GetAtt': ['AssistantApiRole', 'Arn'] },
  environment: { FIREBASE_SERVICE_ACCOUNT_KEY: '${env:FIREBASE_SERVICE_ACCOUNT_KEY, ""}',
    ASSISTANT_WORKER_FUNCTION: '${self:service}-${sls:stage}-assistantWorker' },
  events: [{ http: { method: 'POST', path: 'assistant/runs', private: true } },
    { http: { method: 'GET', path: 'assistant/runs/{runId}', private: true } }],
};
