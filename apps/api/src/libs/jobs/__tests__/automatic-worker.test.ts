import { UserModel } from '../../models/user';
import { SubscriptionModel } from '../../models/subscription';
import { ReviewModel } from '../../models/review';
import { AIUsageModel } from '../../models/ai-usage';
import { AIEvidenceModel, AIJobModel, AIPipelineControlModel } from '../../models/review-pipeline';
import { embeddingInput, PROFILE_ID } from '../../ingestion/identity';

jest.mock('../storage-budget', () => ({ ensureStorageBudget: jest.fn() }));
jest.mock('../../ai/usage', () => ({ reserveUsage: jest.fn().mockResolvedValue({id:'reservation'}), settleUsage:jest.fn() }));
jest.mock('../../ai/observability', () => ({
  observeModelOperation: (_ctx:unknown,_size:number,_config:unknown,run:Function) =>
    run((_n:number,_attempt:number,call:Function) => call()),
}));
const { processAppJobs } = require('../review-worker');
const { reserveUsage } = require('../../ai/usage');
const tenantId='a'.repeat(24),appId='b'.repeat(24),uid='paid-user';
const original=process.env;
afterEach(()=>{ process.env=original; });

test.each([true,false])('rechecks subscription before reserving an automatic batch, downgraded=%s',async downgraded=>{
  process.env={...original,AI_REVIEW_JOBS_ENABLED:'true',AI_EMBEDDINGS_ENABLED:'true',
    AI_CUSTOMER_INDEXING_ENABLED:'true',AI_EMBEDDING_MAX_DB_BYTES:'10000000',AI_MONTHLY_GLOBAL_USD_LIMIT:'1'};
  const owner={uid,apps:[{_id:appId}]};
  jest.spyOn(UserModel,'findOne').mockImplementation(()=>Object.assign(Promise.resolve(owner),
    {select:()=>({lean:async()=>owner})}) as any);
  jest.spyOn(SubscriptionModel,'findOne').mockResolvedValueOnce({status:'active'} as any)
    .mockResolvedValue({status:downgraded?'expired':'active'} as any);
  jest.spyOn(AIUsageModel,'find').mockReturnValue({select:()=>({lean:async()=>[]})} as any);
  jest.spyOn(AIPipelineControlModel,'findOneAndUpdate').mockResolvedValue({} as any);
  jest.spyOn(AIPipelineControlModel,'updateOne').mockResolvedValue({} as any);
  jest.spyOn(AIPipelineControlModel,'exists').mockResolvedValue({_id:'slot'} as any);
  const comment='Login froze';
  jest.spyOn(ReviewModel,'findOne').mockResolvedValue({_id:'review',comment} as any);
  jest.spyOn(AIJobModel,'exists').mockResolvedValue({_id:'job'} as any);
  jest.spyOn(AIJobModel,'find').mockReturnValue({limit:async()=>[]} as any);
  jest.spyOn(AIJobModel,'updateMany').mockResolvedValue({} as any);
  jest.spyOn(AIJobModel,'findOneAndUpdate').mockResolvedValueOnce({_id:'job',appId,tenantId,kind:'embedding',
    reviewId:'review',profileId:PROFILE_ID,inputHash:embeddingInput(comment).inputHash} as any).mockResolvedValue(null);
  const transition=jest.spyOn(AIJobModel,'updateOne').mockResolvedValue({modifiedCount:1} as any);
  jest.spyOn(AIEvidenceModel,'exists').mockResolvedValue(null);
  jest.spyOn(AIEvidenceModel,'findOne').mockReturnValue({select:async()=>null} as any);
  const save=jest.spyOn(AIEvidenceModel,'updateOne').mockResolvedValue({} as any);
  const embed=jest.fn().mockResolvedValue({vectors:[Array(512).fill(0.1)],usage:{inputTokens:4,outputTokens:0}});
  await processAppJobs(tenantId,appId,Date.now()+60000,undefined,embed);
  if(downgraded){
    expect(reserveUsage).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
    expect(transition).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
      $set:expect.objectContaining({state:'deferred',errorCode:'AI_DISABLED'})}));
  }else{
    expect(reserveUsage).toHaveBeenCalledWith(expect.objectContaining({tenantId,actorUid:uid}),
      expect.objectContaining({indexTokenLimit:100000,globalCostLimit:1000000}),expect.anything());
    expect(embed).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({_id:'job',tenantId,appId},expect.anything(),{upsert:true});
  }
});
