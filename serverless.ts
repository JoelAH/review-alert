import type { AWS } from '@serverless/typescript';

import updateProfile  from '@functions/update-reviews';

const serverlessConfiguration: AWS = {
  service: 'service-name',
  org: 'wimeki',
  frameworkVersion: '3',
  useDotenv: true,
  plugins: ['serverless-esbuild', 'serverless-offline', 'serverless-dotenv-plugin', 'serverless-deployment-bucket'],
  provider: {
    name: 'aws',
    region: 'us-east-1',
    stage: "${opt:stage, 'dev'}",
    runtime: 'nodejs18.x',
    timeout: 30,
    deploymentBucket: {
      name: 'service-deployment-${self:provider.stage}',
      blockPublicAccess: true
    },
    apiGateway: {
      shouldStartNameWithService: true,
      restApiId: {
        "Fn::ImportValue": "ApiGatewayRestApiId-${self:provider.stage}"
      },
      restApiRootResourceId: {
        "Fn::ImportValue": "ApiGatewayRestApiRootResourceId-${self:provider.stage}"
      }
    },
    environment: {
      AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
      NODE_OPTIONS: '--enable-source-maps --stack-trace-limit=1000',
      USER_REPORTED_ARN: 'arn:aws:sns:${aws:region}:${aws:accountId}:user-reported-${self:provider.stage}',
      DB_URI: '${env:DB_URI}'
    },
    iam: {
      role: {
        statements: [
          {
            Effect: 'Allow',
            Action: [
              'SNS:Publish'
            ],
            Resource: '*'
          }
        ]
      }
    }
  },
  // import the function via paths
  functions: { updateProfile },
  package: { individually: true },
  custom: {
    esbuild: {
      bundle: true,
      minify: false,
      sourcemap: true,
      exclude: [],
      target: 'node18',
      define: { 'require.resolve': undefined },
      platform: 'node',
      concurrency: 10,
    },
  },
  resources: {
    Resources: {
      UserReportedTopic: {
        Type: 'AWS::SNS::Topic',
        Properties: {
          TopicName: 'user-reported-${self:provider.stage}',
          DisplayName: 'User Reported SNS'
        }
      }
    }
  }
};

module.exports = serverlessConfiguration;
