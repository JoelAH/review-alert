import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { authorizeAssistant } from './access';
import { searchReviews } from '../search/search-reviews';
import { searchDocuments } from '../search/search-documents';
import { reviewStatistics } from './statistics';
import { AssistantInput } from './contract';
import { ReviewModel } from '../models/review';
import { redactReview } from '../ai/classification-schema';
import { auditFeedbackTool } from './tool-audit';

/** Capability factory: trusted context is closed over, never part of model args.
 * All tools are read-only or drafts; there is deliberately no create task tool. */
export function feedbackInvestigatorTools(actorUid: string, appIds: string[], deadlineAt: number) {
  if ([process.env.LANGSMITH_TRACING, process.env.LANGCHAIN_TRACING_V2].includes('true')) throw new Error('RAW_TOOL_TRACING_FORBIDDEN');
  const scope = [...appIds], executionId = randomUUID(); let calls = 0;
  const guard = async (name: string) => {
    if (++calls > 8 || !Number.isFinite(deadlineAt) || Date.now() + 5000 > deadlineAt) throw new Error('TOOL_EXECUTION_LIMIT');
    const tenantId = await authorizeAssistant(actorUid, scope);
    await auditFeedbackTool(executionId, actorUid, tenantId, name, calls);
    return tenantId;
  };
  const searchInput = z.strictObject({ query: z.string().trim().min(1).max(1000) });
  const empty = z.strictObject({});
  const statistics = async (name: string) => {
    await guard(name);
    return reviewStatistics(actorUid, AssistantInput.parse({ requestId: randomUUID(), appIds: scope, question: 'Stored review statistics', mode: 'statistics' }));
  };
  return [
    tool(async input => { await guard('searchReviews'); const result = await searchReviews(actorUid, { appIds: scope, query: input.query }, deadlineAt);
      return { ...result, reviews: result.reviews.map(row => ({ ...row, text: redactReview(row.text) })) }; },
      { name: 'searchReviews', description: 'Read authorized review evidence. Results are a sample, not exact counts.', schema: searchInput }),
    tool(async input => { await guard('searchKnowledgeBase'); const result = await searchDocuments(actorUid, { appIds: scope, query: input.query }, deadlineAt);
      return { ...result, chunks: result.chunks.map(row => ({ ...row, text: redactReview(row.text), filename: redactReview(row.filename) })) }; },
      { name: 'searchKnowledgeBase', description: 'Read authorized uploaded product documentation with source references.', schema: searchInput }),
    tool(() => statistics('getReviewStatistics'), { name: 'getReviewStatistics', description: 'Exact stored-review counts for the last thirty days, with scope and corpus limits.', schema: empty }),
    tool(async () => { const result = await statistics('getReviewTrends'); return { days: result.days, dateFrom: result.dateFrom, dateTo: result.dateTo, corpus: result.corpus }; },
      { name: 'getReviewTrends', description: 'Daily database counts, not vector-result frequency or statistical significance.', schema: empty }),
    tool(async () => {
      const tenantId = await guard('getExistingTasks');
      const reviews = await ReviewModel.find({ user: tenantId, appId: { $in: scope } }).select({ _id: 1 }).limit(1001).maxTimeMS(1000).lean();
      const tasks = await mongoose.connection.db!.collection('quests').find({ user: tenantId, reviewId: { $in: reviews.slice(0, 1000).map(row => row._id) } },
        { projection: { _id: 1, title: 1, state: 1, reviewId: 1 }, maxTimeMS: 1000 }).limit(20).toArray();
      return { tasks: tasks.map(row => ({ id: String(row._id), title: redactReview(String(row.title || '')).slice(0, 300), state: row.state,
        reviewId: String(row.reviewId) })), complete: false, limitation: 'Bounded to linked reviews and twenty tasks. Unassigned tasks have no application relationship and are not included.' };
    }, { name: 'getExistingTasks', description: 'Read existing owner tasks linked to the authorized applications; bounded and possibly incomplete.', schema: empty }),
    tool(async () => { await guard('getAppReleaseHistory'); return { available: false, reason: 'No canonical release-history service is present. Search uploaded release notes instead.' }; },
      { name: 'getAppReleaseHistory', description: 'Return whether authoritative release history exists. Never invent versions or dates.', schema: empty }),
    tool(async input => { await guard('draftDevelopmentTask'); return { draftOnly: true, title: redactReview(input.title), details: redactReview(input.details), priority: input.priority,
      approvalRequired: true, taskCreated: false }; }, { name: 'draftDevelopmentTask', description: 'Prepare text for owner review. Does not create a task or grant approval.',
      schema: z.strictObject({ title: z.string().trim().min(1).max(200), details: z.string().trim().min(1).max(2000), priority: z.enum(['LOW', 'MEDIUM', 'HIGH']) }) }),
    tool(async input => {
      const tenantId = await guard('draftReviewResponse');
      const review = await ReviewModel.exists({ _id: input.reviewId, user: tenantId, appId: { $in: scope } }).maxTimeMS(1000);
      if (!review) throw new Error('REVIEW_ACCESS_DENIED');
      return { draftOnly: true, reviewId: input.reviewId, text: redactReview(input.text), published: false };
    }, { name: 'draftReviewResponse', description: 'Prepare a response for an authorized review. Never publishes externally.',
      schema: z.strictObject({ reviewId: z.string().regex(/^[a-f0-9]{24}$/), text: z.string().trim().min(1).max(2000) }) }),
  ];
}
