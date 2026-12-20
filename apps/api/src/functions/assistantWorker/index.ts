import { handlerPath } from '@libs/handler-resolver';
export default { handler: `${handlerPath(__dirname)}/handler.main`, timeout: 120, memorySize: 512,
  maximumRetryAttempts: 0, maximumEventAge: 60 };
