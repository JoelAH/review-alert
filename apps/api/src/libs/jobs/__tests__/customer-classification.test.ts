import { UserModel } from '../../models/user';
import { SubscriptionModel } from '../../models/subscription';
import { ReviewModel } from '../../models/review';
import { AuditLogModel } from '../../models/audit-log';
import { AIUsageModel } from '../../models/ai-usage';
import { AIEvidenceModel, AIJobModel, AIPipelineControlModel } from '../../models/review-pipeline';
import { reviewHash } from '../../ingestion/identity';

jest.mock('../../ai/provider', () => ({ invokeClassification: jest.fn() }));
jest.mock('../../ai/run-history', () => ({ saveClassificationRun: jest.fn() }));
jest.mock('../../ai/usage', () => ({ reserveUsage: jest.fn().mockResolvedValue({}), settleUsage: jest.fn() }));
const { invokeClassification } = require('../../ai/provider');
const { reserveUsage } = require('../../ai/usage');
const { processAppJobs } = require('../review-worker');
const { classificationPlan } = require('../classification-policy');
const tenantId = 'a'.repeat(24), appId = 'b'.repeat(24), uid = 'customer', id = 'c'.repeat(24);
const original = process.env;
const comment = 'Login hangs', contentHash = reviewHash(comment);
const review = { _id: id, user: tenantId, appId, comment, contentHash, aiQueuePending: false, analysisStatus: 'pending' };
beforeEach(() => {
  process.env = { ...original, AI_REVIEW_JOBS_ENABLED: 'true', AI_CLASSIFICATION_ENABLED: 'true',
    AI_CUSTOMER_CLASSIFICATION_ENABLED: 'true', AI_MONTHLY_GLOBAL_USD_LIMIT: '0.01',
    AI_OWNER_UIDS: '', AI_EMBEDDINGS_ENABLED: 'false', AI_CUSTOMER_INDEXING_ENABLED: 'false' };
  const owner = { uid, apps: [{ _id: appId }, { _id: id }] };
  jest.spyOn(UserModel,'findOne').mockImplementation(() => Object.assign(Promise.resolve(owner),
    { select: () => ({ lean: async () => owner }) }) as any);
  jest.spyOn(SubscriptionModel,'findOne').mockResolvedValue({ proOverride: true } as any);
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });

it('limits free accounts to their first app and rechecks a downgrade', async () => {
  expect(await classificationPlan(uid,tenantId,id)).toMatchObject({ batchSize: 10, requests: 20 });
  (SubscriptionModel.findOne as jest.Mock).mockResolvedValue(null);
  await expect(classificationPlan(uid,tenantId,id)).rejects.toThrow('AI_DISABLED');
  expect(await classificationPlan(uid,tenantId,appId)).toMatchObject({ batchSize: 5, requests: 1 });
});

it.each([true,false])('processes a pending embedded review without email, exhausted=%s', async exhausted => {
  const audit = jest.spyOn(AuditLogModel,'create').mockResolvedValue({} as any);
  jest.spyOn(AIUsageModel,'exists').mockResolvedValue(exhausted ? { _id:'quota' } as any : null);
  jest.spyOn(AIPipelineControlModel,'findOneAndUpdate').mockResolvedValue({} as any);
  jest.spyOn(AIPipelineControlModel,'updateOne').mockResolvedValue({} as any);
  jest.spyOn(AIPipelineControlModel,'exists').mockResolvedValue({ _id:'slot' } as any);
  jest.spyOn(ReviewModel,'find').mockReturnValue({ sort: () => ({ limit: async () => [review] }) } as any);
  jest.spyOn(ReviewModel,'findOne').mockResolvedValue(review as any);
  jest.spyOn(ReviewModel,'updateOne').mockResolvedValue({ modifiedCount:1 } as any);
  const save = jest.spyOn(ReviewModel,'findOneAndUpdate').mockResolvedValue({ ...review, quest:'BUG' } as any);
  jest.spyOn(AIJobModel,'find').mockReturnValue({ limit:async () => [] } as any);
  jest.spyOn(AIJobModel,'updateMany').mockResolvedValue({} as any);
  jest.spyOn(AIJobModel,'findOneAndUpdate').mockResolvedValueOnce({ _id:'job',appId,tenantId,kind:'classification',
    reviewId:id,inputHash:contentHash } as any).mockResolvedValue(null);
  jest.spyOn(AIJobModel,'updateOne').mockResolvedValue({ modifiedCount:1, upsertedCount:1 } as any);
  jest.spyOn(AIEvidenceModel,'updateMany').mockResolvedValue({} as any);
  invokeClassification.mockResolvedValue({ parsed: { results: [{ id, sentiment:'NEGATIVE', category:'BUG',
    priority:'HIGH', summary:'Login issue' }] }, usage: { inputTokens:150, outputTokens:40 } });
  await processAppJobs(tenantId,appId,Date.now()+60000);
  if (exhausted) {
    expect(invokeClassification).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ event:'CLASSIFICATION_DEFERRED' }));
  } else {
    expect(reserveUsage).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
      classificationPlan:expect.objectContaining({ requests:20 }), attempts:1, globalCostLimit:10000 }),expect.anything());
    expect(invokeClassification).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ contentHash }),expect.objectContaining({
      $set:expect.objectContaining({ sentiment:'NEGATIVE', quest:'BUG', priority:'HIGH' }) }),expect.anything());
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ event:'REVIEW_CLASSIFIED' }));
  }
  expect(global.fetch).not.toHaveBeenCalled();
});
