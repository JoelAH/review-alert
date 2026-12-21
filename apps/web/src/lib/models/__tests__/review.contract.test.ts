/** @jest-environment node */
import ReviewModel, { formatReview, ReviewSentiment, ReviewQuest, ReviewPriority } from '../server/review';
import { ReviewSentiment as ClientSentiment, ReviewQuest as ClientQuest, ReviewPriority as ClientPriority } from '../client/review';
import fixture from '../../../../../../test/fixtures/review-lifecycle.json';

it('reads the same tenant/app/review identity and classification contract as the API', () => {
  const review = new ReviewModel(fixture.review);
  expect(review.validateSync()).toBeUndefined();
  expect(formatReview(review)).toEqual(expect.objectContaining({
    _id: fixture.review._id, user: fixture.owner._id, appId: fixture.app._id,
    comment: fixture.review.comment, sentiment: 'NEGATIVE', quest: 'BUG', priority: 'HIGH',
  }));
});

it('keeps browser and server classification vocabularies compatible', () => {
  expect(ClientSentiment).toEqual(ReviewSentiment);
  expect(ClientQuest).toEqual(ReviewQuest);
  expect(ClientPriority).toEqual(ReviewPriority);
});

it('preserves backend-generated summaries through the web schema and formatter', () => {
  const review = new ReviewModel(fixture.review);
  expect(formatReview(review).summary).toBe(fixture.review.summary);
});
