import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// js-yaml is already supplied by the existing Serverless development tooling.
const yaml = require('js-yaml');
const schema = yaml.DEFAULT_SCHEMA.extend(['Ref', 'GetAtt', 'Sub', 'If', 'And', 'Equals'].flatMap(tag =>
  ['scalar', 'sequence'].map(kind => new yaml.Type(`!${tag}`, { kind, construct: (value: any) => ({ [tag === 'Ref' ? 'Ref' : `Fn::${tag}`]: value }) }))));
const template = yaml.load(readFileSync(resolve(__dirname, '../../../infra/document-storage.yml'), 'utf8'), { schema });
function evaluate(value: any, parameters: Record<string, string>): any {
  if (Array.isArray(value)) return value.map(item => evaluate(item, parameters));
  if (!value || typeof value !== 'object') return value;
  if (value.Ref) return parameters[value.Ref];
  if (value['Fn::Equals']) { const [a, b] = evaluate(value['Fn::Equals'], parameters); return a === b; }
  if (value['Fn::And']) return value['Fn::And'].every((part: any) => evaluate(part, parameters));
  if (value['Fn::If']) { const [condition, yes, no] = value['Fn::If']; return evaluate(evaluate(template.Conditions[condition], parameters) ? yes : no, parameters); }
  return value;
}
it('keeps localhost off by default and enables only the exact dev origin on explicit opt-in', () => {
  expect(template.Parameters.EnableLocalhostUploads.Default).toBe('false');
  expect(template.Parameters.EnableLocalhostUploads.AllowedValues).toEqual(['false', 'true']);
  const origins = template.Resources.DocumentBucket.Properties.CorsConfiguration.CorsRules[0].AllowedOrigins;
  const params = { Stage: 'dev', AllowedOrigin: 'https://www.appreviewquest.com', EnableLocalhostUploads: 'false' };
  expect(evaluate(origins, params)).toEqual([params.AllowedOrigin]);
  expect(evaluate(origins, { ...params, EnableLocalhostUploads: 'true' })).toEqual([params.AllowedOrigin, 'http://localhost:8000']);
  expect(evaluate(origins, { ...params, Stage: 'prod', EnableLocalhostUploads: 'true' })).toEqual([params.AllowedOrigin]);
});
it('retains private bucket, create-only policy, encryption, ownership and PUT-only CORS', () => {
  const bucket = template.Resources.DocumentBucket;
  expect(Object.values(bucket.Properties.PublicAccessBlockConfiguration)).toEqual([true, true, true, true]);
  expect(bucket.DeletionPolicy).toBe('Retain');
  expect(bucket.Properties.CorsConfiguration.CorsRules[0].AllowedMethods).toEqual(['PUT']);
  expect(bucket.Properties.OwnershipControls.Rules[0].ObjectOwnership).toBe('BucketOwnerEnforced');
  expect(bucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm).toBe('AES256');
  expect(template.Resources.DocumentBucketPolicy.Properties.PolicyDocument.Statement[1]).toMatchObject({ Effect: 'Deny', Action: 's3:PutObject', Condition: { StringNotEquals: { 's3:if-none-match': '*' } } });
  expect(Object.keys(template.Resources)).toHaveLength(3);
});
