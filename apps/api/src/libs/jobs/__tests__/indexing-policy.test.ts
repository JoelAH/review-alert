import { UserModel } from '../../models/user';
import { SubscriptionModel } from '../../models/subscription';
import { AIUsageModel } from '../../models/ai-usage';
import { AIEvidenceModel } from '../../models/review-pipeline';
import { embeddingConfig, indexingEnabled } from '../../ai/embeddings';
import { eligibleScope, isPro, withCustomerIndexing } from '../indexing-policy';
import { pruneRemovedAppVectors } from '../index-cleanup';

const tenant = 'a'.repeat(24), app = 'b'.repeat(24), uid = 'customer';
const original = process.env;
let subscription: any, rows: any[], apps: any[];
beforeEach(() => {
  process.env = { ...original, AI_CUSTOMER_INDEXING_ENABLED:'true', AI_EMBEDDINGS_ENABLED:'true',
    AI_REVIEW_JOBS_ENABLED:'true', AI_EMBEDDING_MAX_DB_BYTES:'100000', AI_MONTHLY_GLOBAL_USD_LIMIT:'1' };
  subscription = { status: 'active' };
  apps = [{ _id: app }];
  rows = [];
  jest.spyOn(UserModel, 'findOne').mockImplementation(() => ({ select: () => ({ lean: async () => ({ apps }) }) }) as any);
  jest.spyOn(SubscriptionModel, 'findOne').mockImplementation(() => Promise.resolve(subscription) as any);
  jest.spyOn(AIUsageModel, 'find').mockImplementation(() => ({ select: () => ({ lean: async () => rows }) }) as any);
});
afterEach(() => { process.env = original; });

test('matches paid-through, override, and expired subscription rules', () => {
  expect(isPro({status:'cancelled',expiresAt:new Date(101)},100)).toBe(true);
  expect(isPro({status:'cancelled',expiresAt:new Date(100)},100)).toBe(false);
  expect(isPro({status:'expired',proOverride:true})).toBe(true);
  expect(isPro({status:'past_due'})).toBe(false);
  expect(isPro(null)).toBe(false);
});
test('subscription permits one scoped worker without allowing another tenant, app or UID', async () => {
  const work = jest.fn(async () => {
    expect(embeddingConfig(uid,tenant,app).indexTokenLimit).toBe(100000);
    expect(indexingEnabled(app,app)).toBe(false);
    expect(indexingEnabled(tenant,tenant)).toBe(false);
    expect(() => embeddingConfig('different',tenant,app)).toThrow('AI_DISABLED');
    subscription = {status:'expired'};
    expect(await eligibleScope(uid,tenant,app)).toBeUndefined();
  });
  await withCustomerIndexing(uid,tenant,app,work);
  expect(indexingEnabled(tenant,app)).toBe(false);
  await withCustomerIndexing(uid,tenant,app,work);
  expect(work).toHaveBeenCalledTimes(1);
});
test('missing spend limits, extra apps and exhausted budgets fail closed', async () => {
  const work = jest.fn();
  delete process.env.AI_MONTHLY_GLOBAL_USD_LIMIT;
  await expect(withCustomerIndexing(uid,tenant,app,work)).rejects.toThrow('AI_CONFIGURATION');
  process.env.AI_MONTHLY_GLOBAL_USD_LIMIT='1';
  apps.unshift(...Array(50).fill({_id:tenant}));
  await withCustomerIndexing(uid,tenant,app,work);
  apps = [{_id:app}];
  const period = new Date().toISOString().slice(0,7);
  rows = [{_id:'global:'+period,estimatedCostMicroUsd:1000000}];
  await withCustomerIndexing(uid,tenant,app,work);
  rows = [{_id:'review-index:'+tenant+':'+period,tokens:100000}];
  await withCustomerIndexing(uid,tenant,app,work);
  expect(work).not.toHaveBeenCalled();
});
test('cleanup rechecks removal and deletes only the corresponding review vectors',async()=>{
  jest.spyOn(AIEvidenceModel,'aggregate').mockReturnValue({option:async()=>[
    {_id:{tenantId:tenant,appId:app}},{_id:{tenantId:tenant,appId:tenant}}
  ]} as any);
  jest.spyOn(UserModel,'exists').mockResolvedValueOnce(null).mockResolvedValueOnce({_id:tenant} as any);
  const remove=jest.spyOn(AIEvidenceModel,'deleteMany').mockReturnValue({maxTimeMS:async()=>({})} as any);
  await pruneRemovedAppVectors();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith({tenantId:tenant,appId:tenant,sourceType:'review'});
});
