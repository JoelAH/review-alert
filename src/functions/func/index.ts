import { handlerPath } from '@libs/handler-resolver';
import schema from './schema';

export default {
  handler: `${handlerPath(__dirname)}/handler.main`,
  events: [
    {
      http: {
        method: 'method',
        path: 'path',
        cors: true,
        authorizer: {
          type: 'COGNITO_USER_POOLS',
          authorizerId: {
            'Fn::ImportValue': "AuthenticationService-${self:provider.stage}"
         }
        },
        request: {
          schemas: {
            'application/json': schema,
          },
        },
      },
    },
  ],
};
