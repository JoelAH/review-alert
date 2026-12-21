const fixture = require('../../../../../../test/fixtures/review-lifecycle.json');
const { ReviewModel } = require('../review');

it('accepts the shared classified-review fixture without a database connection', () => {
  const review = new ReviewModel(fixture.review);
  expect(review.validateSync()).toBeUndefined();
  expect(review.user.toString()).toBe(fixture.owner._id);
  expect(review.appId.toString()).toBe(fixture.app._id);
  expect(review.summary).toBe(fixture.review.summary);
  expect(review.toObject()).toEqual(expect.objectContaining({
    comment: fixture.review.comment, sentiment: 'NEGATIVE', quest: 'BUG', priority: 'HIGH', rating: 1,
  }));
});

export {};
