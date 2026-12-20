import { handlerPath } from '@libs/handler-resolver';
export default {
  handler: `${handlerPath(__dirname)}/handler.main`, timeout: 28, memorySize: 512,
  environment: { FIREBASE_SERVICE_ACCOUNT_KEY: '${env:FIREBASE_SERVICE_ACCOUNT_KEY, ""}' },
  events: [
    { http: { method: 'POST', path: 'documents', private: true } },
    { http: { method: 'GET', path: 'documents', private: true } },
    { http: { method: 'POST', path: 'documents/{documentId}/complete', private: true } },
    { http: { method: 'POST', path: 'documents/{documentId}/process', private: true } },
    { http: { method: 'DELETE', path: 'documents/{documentId}', private: true } },
  ],
};
