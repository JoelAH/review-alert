import assert = require('node:assert/strict');
import mongoose, { Types } from 'mongoose';
import { persistSourceReview } from '../libs/ingestion/persist';
import { ReviewModel } from '../libs/models/review';
import { UserModel } from '../libs/models/user';
import { AIUsageModel } from '../libs/models/ai-usage';
import { AIRunModel } from '../libs/models/ai-run';
import { AIJobModel, AIEvidenceModel, ReviewSourceModel, AIPipelineControlModel, AIBackfillModel } from '../libs/models/review-pipeline';
import { enqueueReviewJobs, claimReviewJob, recoverExpiredJobs, transitionJob, claimPipelineSlot } from '../libs/jobs/review-jobs';
import { processAppJobs } from '../libs/jobs/review-worker';
import { backfillReviewPage } from '../libs/jobs/backfill';
import { PROFILE_ID, embeddingInput, reviewHash, hash } from '../libs/ingestion/identity';

async function main() {
  const uri = process.env.FEATURE05_TEST_URI;
  if (!uri) throw new Error('FEATURE05_TEST_URI_REQUIRED');
  const target = new URL(uri);
  if (target.protocol !== 'mongodb:' || target.hostname !== '127.0.0.1' || target.pathname !== '/appreviewquest_feature05_test' ||
      target.username || target.password) throw new Error('ISOLATED_LOCAL_DATABASE_REQUIRED');
  Object.assign(process.env, { OPENAI_API_KEY: 'integration-not-a-real-key', AI_REVIEW_JOBS_ENABLED: 'true', AI_EMBEDDINGS_ENABLED: 'true',
    AI_CLASSIFICATION_ENABLED: 'false', AI_OWNER_UIDS: 'integration-owner', AI_TRACE_EXPORT_ENABLED: 'false', LANGSMITH_TRACING: 'false',
    AI_EMBEDDING_MAX_DB_BYTES: '1073741824',
    LANGCHAIN_TRACING_V2: 'false', AI_MONTHLY_GLOBAL_TOKEN_LIMIT: '1000000', AI_MONTHLY_TENANT_TOKEN_LIMIT: '1000000',
    AI_MONTHLY_USER_TOKEN_LIMIT: '1000000', AI_MONTHLY_REQUEST_LIMIT: '1000' });
  // External traffic is forbidden. Classification's real SDK receives fake HTTP.
  let modelCalls = 0;
  global.fetch = (async (_url: any, init: any) => {
    assert.equal(String(_url), 'https://api.openai.com/v1/responses');
    modelCalls++;
    const body = JSON.parse(init.body);
    const message = body.input.find((x: any) => x.role === 'user');
    const text = typeof message.content === 'string' ? message.content : message.content.map((x: any) => x.text).join('');
    const reviews = JSON.parse(text);
    const results = reviews.map((r: any) => ({ id: r.id, sentiment: 'NEGATIVE', category: 'BUG', priority: 'HIGH', summary: 'Synthetic login problem.' }));
    return new Response(JSON.stringify({ id: 'resp_fake', object: 'response', status: 'completed', model: 'gpt-6-luna',
      output: [{ id: 'msg_fake', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ results }), annotations: [] }] }],
      usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  let embeddingCalls = 0;
  const batches: number[] = [];
  const embed = async (texts: string[]) => {
    embeddingCalls++; batches.push(texts.length);
    assert.ok(texts.length <= 32);
    assert.ok(texts.reduce((n, t) => n + Buffer.byteLength(t) + 16, 0) <= 25000);
    await new Promise(resolve => setTimeout(resolve, 15));
    return { vectors: texts.map(() => Array(512).fill(0.01)), usage: { inputTokens: texts.reduce((n, t) => n + Buffer.byteLength(t), 0), outputTokens: 0 } };
  };
  const deadline = () => Date.now() + 120000;
  const pass = (name: string) => console.log(`PASS ${name}`);
  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 3000 });
    const models: mongoose.Model<any>[] = [ReviewModel, UserModel, AIUsageModel, AIRunModel, AIJobModel, AIEvidenceModel, ReviewSourceModel, AIPipelineControlModel, AIBackfillModel];
    for (const model of models) { await model.createCollection(); await model.deleteMany({}); }
    const tenantId = String(new Types.ObjectId()), appId = String(new Types.ObjectId());
    const owner = { tenantId, appId, actorUid: 'integration-owner', store: 'GooglePlay', externalAppId: 'test.app' };
    const base = { name: 'Synthetic reviewer', comment: 'Login crashes. Email a@example.test', date: new Date('2026-11-01'),
      sourceUpdatedAt: new Date('2026-11-01'), rating: 1, sourceReviewId: 'platform-1', sourceUrl: 'https://play.google.com/store/apps/details?id=test.app&reviewId=platform-1', appVersion: '2.4' };
    await UserModel.create({ _id: tenantId, uid: owner.actorUid, email: 'synthetic@example.test', apps: [{ _id: appId, store: 'GooglePlay', appId: 'test.app', url: 'https://play.google.com/store/apps/details?id=test.app' }] });
    const imported = await Promise.all(Array.from({ length: 12 }, () => persistSourceReview(owner, base)));
    assert.equal(await ReviewModel.countDocuments({ user: tenantId, appId }), 1);
    assert.equal(await ReviewSourceModel.countDocuments({ tenantId, appId }), 1);
    assert.equal(imported.filter(r => r.created).length, 1);
    pass('concurrent imports choose one canonical review and source identity');
    let current = imported[0].review;
    const originalId = String(current._id);
    const otherTenant = String(new Types.ObjectId());
    await persistSourceReview({ ...owner, tenantId: otherTenant }, base);
    assert.equal(await ReviewModel.countDocuments({}), 2);
    pass('same platform ID stays isolated by tenant');
    await enqueueReviewJobs(current, owner.actorUid);
    await Promise.all([processAppJobs(tenantId, appId, deadline(), undefined, embed), processAppJobs(tenantId, appId, deadline(), undefined, embed)]);
    assert.equal(embeddingCalls, 1);
    let evidence = await AIEvidenceModel.findOne({ tenantId, appId }).select('+vector');
    assert.equal(evidence.vector.length, 512);
    assert.equal(evidence.profileId, PROFILE_ID);
    assert.equal(evidence.sourceContentHash, reviewHash(base.comment));
    pass('concurrent workers generate and persist one embedding under an atomic lease');
    current = (await persistSourceReview(owner, { ...base, rating: 3 })).review;
    await enqueueReviewJobs(current, owner.actorUid);
    await processAppJobs(tenantId, appId, deadline(), undefined, embed);
    assert.equal(embeddingCalls, 1);
    assert.equal((await AIEvidenceModel.findOne({ tenantId, appId })).rating, 3);
    pass('unchanged text and metadata-only updates reuse vectors');
    current = (await persistSourceReview(owner, { ...base, rating: 3, comment: base.comment.replace('a@', 'b@'), sourceUpdatedAt: new Date('2026-11-02') })).review;
    await enqueueReviewJobs(current, owner.actorUid);
    assert.equal(embeddingInput(base.comment).inputHash, embeddingInput(current.comment).inputHash);
    assert.equal(await AIEvidenceModel.countDocuments({ tenantId, appId }), 1);
    assert.equal((await AIEvidenceModel.findOne({ tenantId, appId })).sourceContentHash, reviewHash(current.comment));
    pass('redaction-equivalent edits refresh provenance without paid re-embedding');
    current = (await persistSourceReview(owner, { ...base, comment: 'Login freezes after entering a password.', sourceUpdatedAt: new Date('2026-11-03') })).review;
    assert.equal(String(current._id), originalId);
    assert.equal((await AIEvidenceModel.findOne({ tenantId, appId })).status, 'stale');
    await processAppJobs(tenantId, appId, deadline(), undefined, embed); // Repairs durable enqueue intent.
    assert.equal(embeddingCalls, 2);
    assert.equal(await AIEvidenceModel.countDocuments({ tenantId, appId, status: 'ready' }), 1);
    assert.equal((await ReviewModel.findById(originalId)).aiQueuePending, false);
    pass('content edits keep the review ID, invalidate old vectors, and repair interrupted enqueue');
    const older = await persistSourceReview(owner, base);
    assert.equal(older.changed, false);
    assert.equal(older.review.comment, current.comment);
    pass('older platform snapshots cannot overwrite newer content');
    process.env.AI_CLASSIFICATION_ENABLED = 'true';
    assert.equal((await AIJobModel.findOne({ tenantId, appId, kind: 'classification', inputHash: reviewHash(current.comment) })).notifyOwner, false);
    // Exercise scheduled notification intent explicitly. Manual/backfilled reviews
    // have false intent and must not generate historical email bursts.
    await ReviewModel.updateOne({ _id: originalId }, { $set: { date: new Date(), aiNotifyPending: true } });
    await AIJobModel.updateOne({ tenantId, appId, kind: 'classification', inputHash: reviewHash(current.comment) }, { $set: { notifyOwner: true } });
    let notifications = 0;
    await processAppJobs(tenantId, appId, deadline(), async () => { notifications++; }, embed);
    assert.equal(modelCalls, 1);
    assert.equal(notifications, 1);
    const classified = await ReviewModel.findById(originalId);
    assert.equal(classified.analysisContentHash, reviewHash(classified.comment));
    await processAppJobs(tenantId, appId, deadline(), async () => { notifications++; }, embed);
    assert.equal(modelCalls, 1); assert.equal(notifications, 1);
    pass('real LangChain classification with fake HTTP persists once and avoids duplicate notifications');
    process.env.AI_CLASSIFICATION_ENABLED = 'false';
    current = (await persistSourceReview(owner, { ...base, comment: 'Crashes after logout.', sourceUpdatedAt: new Date('2026-11-04') })).review;
    await enqueueReviewJobs(current, owner.actorUid);
    const expired = await claimReviewJob(tenantId, appId, 'embedding');
    await AIJobModel.updateOne({ _id: expired._id }, { $set: { leaseUntil: new Date(0) } });
    await recoverExpiredJobs(tenantId, appId);
    assert.equal(await transitionJob(expired, 'leased', 'calling'), false);
    await processAppJobs(tenantId, appId, deadline(), undefined, embed);
    assert.equal(embeddingCalls, 3);
    pass('expired pre-call leases recover while stale workers fail fencing checks');
    current = (await persistSourceReview(owner, { ...base, comment: 'Cannot reset my password.', sourceUpdatedAt: new Date('2026-11-05') })).review;
    await enqueueReviewJobs(current, owner.actorUid);
    const uncertain = await claimReviewJob(tenantId, appId, 'embedding');
    assert.equal(await transitionJob(uncertain, 'leased', 'calling'), true);
    await AIJobModel.updateOne({ _id: uncertain._id }, { $set: { leaseUntil: new Date(0) } });
    await processAppJobs(tenantId, appId, deadline(), undefined, embed);
    assert.equal(embeddingCalls, 3);
    assert.equal((await AIJobModel.findById(uncertain._id)).state, 'uncertain');
    pass('expired calls are held uncertain instead of automatically billed again');
    await AIEvidenceModel.create({ _id: uncertain._id, tenantId, appId, sourceId: current._id,
      profileId: PROFILE_ID, inputHash: uncertain.inputHash, sourceContentHash: reviewHash(current.comment),
      vector: Array(512).fill(0.01), dimensions: 512, status: 'ready' });
    await processAppJobs(tenantId, appId, deadline(), undefined, embed);
    assert.equal((await AIJobModel.findById(uncertain._id)).state, 'done');
    assert.equal(embeddingCalls, 3);
    pass('persisted results reconcile an interrupted job without another model call');
    const app2 = String(new Types.ObjectId());
    await UserModel.updateOne({ _id: tenantId }, { $push: { apps: { _id: app2, store: 'GooglePlay', appId: 'other.app', url: 'https://play.google.com' } } });
    const legacyId = new Types.ObjectId();
    await ReviewModel.create({ _id: legacyId, user: tenantId, appId: app2, name: base.name, comment: base.comment, date: base.date, rating: 1, sentiment: 'NEGATIVE' });
    const adopted = await persistSourceReview({ ...owner, appId: app2 }, base);
    assert.equal(String(adopted.review._id), String(legacyId));
    assert.equal(adopted.changed, false);
    assert.equal(adopted.review.analysisStatus, 'classified');
    pass('exact legacy adoption preserves IDs and existing classifications');
    await ReviewModel.insertMany(Array.from({ length: 104 }, (_, i) => ({ user: tenantId, appId: app2, name: 'Synthetic',
      comment: `Offline synchronization example ${i}`, date: base.date, rating: 3, analysisStatus: 'classified' })));
    assert.equal((await backfillReviewPage(tenantId, app2)).enqueuedPage, 100);
    assert.equal((await backfillReviewPage(tenantId, app2)).enqueuedPage, 5);
    assert.equal((await backfillReviewPage(tenantId, app2)).acquired, false);
    assert.equal(await AIJobModel.countDocuments({ tenantId, appId: app2, kind: 'embedding' }), 105);
    assert.equal(embeddingCalls, 3);
    await assert.rejects(backfillReviewPage(otherTenant, app2));
    pass('backfill is owner-scoped, newest-first, capped at 100, resumable, and makes no model calls');
    for (let n = 0; n < 4; n++) await processAppJobs(tenantId, app2, deadline(), undefined, embed);
    assert.deepEqual(batches.slice(-4), [32, 32, 32, 9]);
    assert.equal(await AIEvidenceModel.countDocuments({ tenantId, appId: app2 }), 105);
    pass('embedding workers enforce 32-input / 25,000-token-bound batches');
    const forgedId = hash('forged-tenant-test');
    const foreign = await ReviewModel.findOne({ user: otherTenant });
    await AIJobModel.create({ _id: forgedId, tenantId, appId, reviewId: foreign._id, kind: 'embedding',
      profileId: PROFILE_ID, inputHash: embeddingInput(foreign.comment).inputHash, state: 'pending', availableAt: new Date(), createdAt: new Date() });
    const callsBefore = embeddingCalls;
    await processAppJobs(tenantId, appId, deadline(), undefined, embed);
    assert.equal(embeddingCalls, callsBefore);
    assert.equal((await AIJobModel.findById(forgedId)).state, 'obsolete');
    pass('a forged cross-tenant review pointer never reaches the provider');
    current = (await persistSourceReview(owner, { ...base, comment: 'Subscription screen stuck.', sourceUpdatedAt: new Date('2026-11-06') })).review;
    process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT = '1';
    await processAppJobs(tenantId, appId, deadline(), undefined, embed);
    assert.equal(embeddingCalls, callsBefore);
    assert.ok(await AIJobModel.exists({ tenantId, appId, kind: 'embedding', state: 'deferred', errorCode: 'AI_QUOTA_EXCEEDED' }));
    pass('shared monthly quotas defer jobs before a paid call');
    process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT = '1000000';
    current = (await persistSourceReview(owner, { ...base, comment: 'The crash returns on startup.', sourceUpdatedAt: new Date('2026-11-07') })).review;
    const originalWrite = AIUsageModel.updateOne;
    AIUsageModel.updateOne = ((filter: any, update: any, options: any) => {
      if (Object.values(update.$set || {}).includes('settled')) return Promise.reject(new Error('Synthetic settlement outage'));
      return originalWrite.call(AIUsageModel, filter, update, options);
    }) as any;
    try { await processAppJobs(tenantId, appId, deadline(), undefined, embed); }
    finally { AIUsageModel.updateOne = originalWrite; }
    assert.equal(embeddingCalls, callsBefore + 1);
    const settlementJob = await AIJobModel.findOne({ tenantId, appId, kind: 'embedding', inputHash: embeddingInput(current.comment).inputHash });
    assert.equal(settlementJob.state, 'uncertain');
    await processAppJobs(tenantId, appId, deadline(), undefined, embed);
    assert.equal(embeddingCalls, callsBefore + 1);
    pass('post-call billing-settlement failures never become automatic paid retries');
    const app3 = String(new Types.ObjectId());
    await UserModel.updateOne({ _id: tenantId }, { $push: { apps: { _id: app3, store: 'GooglePlay', appId: 'removed.app', url: 'https://play.google.com' } } });
    await persistSourceReview({ ...owner, appId: app3 }, base);
    await processAppJobs(tenantId, app3, deadline(), undefined, async texts => {
      const result = await embed(texts);
      await UserModel.updateOne({ _id: tenantId }, { $pull: { apps: { _id: new Types.ObjectId(app3) } } });
      return result;
    });
    assert.equal(await AIEvidenceModel.countDocuments({ tenantId, appId: app3 }), 0);
    assert.ok(await AIJobModel.exists({ tenantId, appId: app3, kind: 'embedding', state: 'obsolete' }));
    pass('app access is rechecked after generation before vector persistence');
    const app4 = String(new Types.ObjectId()), collisionLegacy = new Types.ObjectId();
    await UserModel.updateOne({ _id: tenantId }, { $push: { apps: { _id: app4, store: 'GooglePlay', appId: 'identical.app', url: 'https://play.google.com' } } });
    await ReviewModel.create({ _id: collisionLegacy, user: tenantId, appId: app4, name: base.name,
      comment: base.comment, date: base.date, rating: 1, sentiment: 'NEGATIVE' });
    const copies = await Promise.all(['distinct-a', 'distinct-b'].map(id => persistSourceReview({ ...owner, appId: app4, externalAppId: 'identical.app' }, {
      ...base, sourceReviewId: id, sourceUrl: `https://play.google.com/store/apps/details?id=identical.app&reviewId=${id}`,
    })));
    assert.equal(new Set(copies.map(x => String(x.review._id))).size, 2);
    assert.ok(copies.some(x => String(x.review._id) === String(collisionLegacy)));
    pass('distinct platform IDs competing for one legacy row remain separate reviews');
    const beforeIdentical = embeddingCalls;
    await processAppJobs(tenantId, app4, deadline(), undefined, embed);
    assert.equal(embeddingCalls, beforeIdentical + 1);
    assert.equal(batches[batches.length - 1], 1);
    assert.equal(await AIEvidenceModel.countDocuments({ tenantId, appId: app4 }), 2);
    pass('identical inputs within a batch share one provider embedding while retaining both sources');
    await persistSourceReview({ ...owner, appId: app4, externalAppId: 'identical.app' }, { ...base, sourceReviewId: 'distinct-c' });
    await processAppJobs(tenantId, app4, deadline(), undefined, embed);
    assert.equal(embeddingCalls, beforeIdentical + 1);
    assert.equal(await AIEvidenceModel.countDocuments({ tenantId, appId: app4 }), 3);
    pass('existing same-app content cache serves a new review without paid generation');
    await AIPipelineControlModel.updateOne({ _id: 'evidence' }, { $set: { used: 4999 } });
    const slots = await Promise.allSettled([claimPipelineSlot('evidence', hash('slot-a')), claimPipelineSlot('evidence', hash('slot-b'))]);
    assert.equal(slots.filter(x => x.status === 'fulfilled').length, 1);
    assert.equal((await AIPipelineControlModel.findById('evidence')).used, 5000);
    pass('the global evidence pilot ceiling is atomic under concurrent admission');
    assert.ok(await AIRunModel.exists({ tenantId, operation: 'review.embedding', status: 'completed' }));
    assert.ok(await AIPipelineControlModel.exists({ _id: 'evidence', used: { $lte: 5000 } }));
    console.log('All isolated MongoDB integration checks passed. Provider calls were fake; no production data accessed.');
  } finally { await mongoose.disconnect(); }
}
main().catch(error => { console.error('Pipeline integration failed', error); process.exitCode = 1; });
