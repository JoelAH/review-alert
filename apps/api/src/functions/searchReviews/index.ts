import { handlerPath } from '@libs/handler-resolver';

export default {
  handler: `${handlerPath(__dirname)}/handler.main`,
  timeout: 28,
  environment: { FIREBASE_SERVICE_ACCOUNT_KEY: '${env:FIREBASE_SERVICE_ACCOUNT_KEY, ""}' },
  events: [
    { http: { method: 'POST', path: 'search-reviews', private: true } },
    { http: { method: 'POST', path: 'search-documents', private: true } },
  ],
};
