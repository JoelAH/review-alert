import type { AWS } from '@serverless/typescript';

import updateReviews from '@functions/updateReviews';
import scheduleReviews from '@functions/schedule';
import searchReviews from '@functions/searchReviews';
import documents from '@functions/documents';
import assistant from '@functions/assistant';
import assistantWorker from '@functions/assistantWorker';

const documentRole = { 'Fn::If': ['DocumentStoragePolicyConfigured',
  { 'Fn::GetAtt': ['DocumentExecutionRole', 'Arn'] }, { 'Fn::GetAtt': ['IamRoleLambdaExecution', 'Arn'] }] };

const serverlessConfiguration: AWS = {
  service: 'review-alert-api',
  org: 'wimeki',
  frameworkVersion: '3',
  useDotenv: true,
  plugins: ['serverless-esbuild', 'serverless-offline', 'serverless-dotenv-plugin', 'serverless-deployment-bucket'],
  provider: {
    name: 'aws',
    region: 'us-east-1',
    stage: "${opt:stage, 'dev'}",
    // v3's schema predates nodejs22.x. resources.extensions overrides the actual
    // CloudFormation runtime; the package assertion rejects any uncovered function.
    runtime: 'nodejs20.x',
    deploymentBucket: {
      name: 'review-alert-deployment-${self:provider.stage}',
      blockPublicAccess: true
    },
    apiGateway: {
      minimumCompressionSize: 1024,
      shouldStartNameWithService: true,
      apiKeys: ['review-alert-key']
    },
    environment: {
      AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
      NODE_OPTIONS: '--enable-source-maps --stack-trace-limit=1000',
      DB_URI: '${env:DB_URI}',
      OPENAI_API_KEY: '${env:OPENAI_API_KEY, ""}',
      EMAIL_URL: '${env:EMAIL_URL, ""}',
      EMAIL_API_KEY: '${env:EMAIL_API_KEY, ""}',
      AI_CUSTOMER_CLASSIFICATION_ENABLED: '${env:AI_CUSTOMER_CLASSIFICATION_ENABLED, "false"}',
      AI_FREE_CLASSIFICATION_BATCHES: '${env:AI_FREE_CLASSIFICATION_BATCHES, "1"}',
      AI_PRO_CLASSIFICATION_BATCHES: '${env:AI_PRO_CLASSIFICATION_BATCHES, "20"}',
      AI_CLASSIFICATION_ENABLED: '${env:AI_CLASSIFICATION_ENABLED, "false"}',
      AI_ASSISTANT_ENABLED: '${env:AI_ASSISTANT_ENABLED, "false"}',
      AI_REVIEW_JOBS_ENABLED: '${env:AI_REVIEW_JOBS_ENABLED, "false"}',
      AI_EMBEDDINGS_ENABLED: '${env:AI_EMBEDDINGS_ENABLED, "false"}',
      AI_SEMANTIC_SEARCH_ENABLED: '${env:AI_SEMANTIC_SEARCH_ENABLED, "false"}',
      AI_SEARCH_MIN_SCORE: '${env:AI_SEARCH_MIN_SCORE, "0.69"}',
      DOCUMENT_UPLOADS_ENABLED: '${env:DOCUMENT_UPLOADS_ENABLED, "false"}',
      DOCUMENT_CLEANUP_ENABLED: '${env:DOCUMENT_CLEANUP_ENABLED, "false"}',
      DOCUMENT_EXTRACTION_ENABLED: '${env:DOCUMENT_EXTRACTION_ENABLED, "false"}',
      DOCUMENT_RECOVERY_ENABLED: '${env:DOCUMENT_RECOVERY_ENABLED, "false"}',
      AI_DOCUMENT_EMBEDDINGS_ENABLED: '${env:AI_DOCUMENT_EMBEDDINGS_ENABLED, "false"}',
      AI_DOCUMENT_SEARCH_ENABLED: '${env:AI_DOCUMENT_SEARCH_ENABLED, "false"}',
      AI_DOCUMENT_SEARCH_MIN_SCORE: '${env:AI_DOCUMENT_SEARCH_MIN_SCORE, "0.7"}',
      DOCUMENT_BUCKET_NAME: '${env:DOCUMENT_BUCKET_NAME, ""}',
      DOCUMENT_BUCKET_REGION: '${env:DOCUMENT_BUCKET_REGION, ""}',
      DOCUMENT_BUCKET_OWNER: '${env:DOCUMENT_BUCKET_OWNER, ""}',
      AI_EMBEDDING_MAX_DB_BYTES: '${env:AI_EMBEDDING_MAX_DB_BYTES, ""}',
      AI_CLASSIFICATION_MODEL: '${env:AI_CLASSIFICATION_MODEL, "gpt-6-luna"}',
      AI_CUSTOMER_INDEXING_ENABLED: '${env:AI_CUSTOMER_INDEXING_ENABLED, "false"}',
      AI_PRO_INDEX_MONTHLY_TOKENS: '${env:AI_PRO_INDEX_MONTHLY_TOKENS, "100000"}',
      MCP_INDEX_APPS: '${env:MCP_INDEX_APPS, ""}',
      AI_OWNER_UIDS: '${env:AI_OWNER_UIDS, ""}',
      AI_MONTHLY_GLOBAL_TOKEN_LIMIT: '${env:AI_MONTHLY_GLOBAL_TOKEN_LIMIT, ""}',
      AI_MONTHLY_TENANT_TOKEN_LIMIT: '${env:AI_MONTHLY_TENANT_TOKEN_LIMIT, ""}',
      AI_MONTHLY_USER_TOKEN_LIMIT: '${env:AI_MONTHLY_USER_TOKEN_LIMIT, ""}',
      AI_MONTHLY_REQUEST_LIMIT: '${env:AI_MONTHLY_REQUEST_LIMIT, "1000"}',
      AI_MONTHLY_GLOBAL_USD_LIMIT: '${env:AI_MONTHLY_GLOBAL_USD_LIMIT, ""}',
      LANGSMITH_TRACING: 'false',
      LANGCHAIN_TRACING_V2: 'false',
      AI_TRACE_EXPORT_ENABLED: '${env:AI_TRACE_EXPORT_ENABLED, "false"}',
      AI_TRACE_ENVIRONMENT: '${env:AI_TRACE_ENVIRONMENT, "development"}',
      AI_TRACE_REGION: '${env:AI_TRACE_REGION, "us"}',
      AI_TRACE_SAMPLE_RATE: '${env:AI_TRACE_SAMPLE_RATE, "0.1"}',
      AI_TRACE_HASH_KEY: '${env:AI_TRACE_HASH_KEY, ""}',
      LANGSMITH_API_KEY: '${env:LANGSMITH_API_KEY, ""}',
      LANGSMITH_WORKSPACE_ID: '${env:LANGSMITH_WORKSPACE_ID, ""}',
    }
  },
  // import the function via paths
  functions: {
    ...(process.env.MCP_PACKAGE === 'true' ? { mcp: {
      handler:'src/functions/mcp/handler.main',timeout:28,
      environment:{
        FIREBASE_SERVICE_ACCOUNT_KEY:'${env:FIREBASE_SERVICE_ACCOUNT_KEY, ""}',
        MCP_ENABLED:'${env:MCP_ENABLED, "false"}', MCP_ORIGIN:'${env:MCP_ORIGIN, ""}',
        MCP_CLIENTS:'${env:MCP_CLIENTS, ""}', MCP_SEMANTIC_ENABLED:'${env:MCP_SEMANTIC_ENABLED, "false"}'
      },
      events:[{http:{method:'POST',path:'mcp-gateway',private:true}}]
    }} : {}),
    updateReviews, scheduleReviews, searchReviews, documents, assistant, assistantWorker },
  resources: {
    Conditions: { DocumentStoragePolicyConfigured: { 'Fn::Not': [{ 'Fn::Equals': ['${env:DOCUMENT_STORAGE_POLICY_ARN, ""}', ''] }] } },
    Resources: { AssistantApiRole: {
      Type: 'AWS::IAM::Role', Properties: {
        AssumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: ['lambda.amazonaws.com'] }, Action: ['sts:AssumeRole'] }] },
        ManagedPolicyArns: [{ 'Fn::Sub': 'arn:${AWS::Partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole' }],
        Policies: [{ PolicyName: 'InvokeOnlyAssistantWorker', PolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['lambda:InvokeFunction'], Resource: { 'Fn::GetAtt': ['AssistantWorkerLambdaFunction', 'Arn'] } }] } }],
      },
    }, DocumentExecutionRole: {
      Type: 'AWS::IAM::Role', Condition: 'DocumentStoragePolicyConfigured',
      Properties: {
        AssumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: ['lambda.amazonaws.com'] }, Action: ['sts:AssumeRole'] }] },
        ManagedPolicyArns: [{ 'Fn::Sub': 'arn:${AWS::Partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole' }, '${env:DOCUMENT_STORAGE_POLICY_ARN, ""}'],
      },
    } },
    extensions: {
      ...(process.env.MCP_PACKAGE === 'true' ? {McpLambdaFunction:{Properties:{Runtime:'nodejs22.x'}}}:{}),
      UpdateReviewsLambdaFunction: { Properties: { Runtime: 'nodejs22.x' } },
      ScheduleReviewsLambdaFunction: { Properties: { Runtime: 'nodejs22.x', Role: documentRole } },
      SearchReviewsLambdaFunction: { Properties: { Runtime: 'nodejs22.x' } },
      DocumentsLambdaFunction: { Properties: { Runtime: 'nodejs22.x', Role: documentRole } },
      AssistantLambdaFunction: { Properties: { Runtime: 'nodejs22.x' } },
      AssistantWorkerLambdaFunction: { Properties: { Runtime: 'nodejs22.x' } },
    },
  },
  package: { individually: true, patterns: ['.document-worker/**'] },
  custom: {
    dotenv: { include: [] }, // Only explicitly declared variables enter Lambda.
    esbuild: {
      bundle: true,
      minify: false,
      sourcemap: true,
      exclude: [],
      target: 'node22',
      define: { 'require.resolve': undefined },
      platform: 'node',
      concurrency: 10,
    },
  }
};

module.exports = serverlessConfiguration;
