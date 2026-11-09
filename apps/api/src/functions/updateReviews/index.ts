import { handlerPath } from '@libs/handler-resolver';
import schema from './schema';

export default {
  handler: `${handlerPath(__dirname)}/handler.main`,
  timeout: 28,
  environment: { FIREBASE_SERVICE_ACCOUNT_KEY: '${env:FIREBASE_SERVICE_ACCOUNT_KEY, ""}' },
  events: [
    {
      http: {
        method: 'POST',
        path: 'update-reviews',
        private: true,
        request: {
          schemas: {
            'application/json': schema.properties.body,
          },
        },
      },
    },
  ],
};
