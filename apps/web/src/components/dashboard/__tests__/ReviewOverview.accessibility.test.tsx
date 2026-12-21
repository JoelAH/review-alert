import React from 'react';
import { render } from '@testing-library/react';
import { axe } from 'jest-axe';
import ReviewOverview from '../ReviewOverview';
it('exposes an accessible named overview when there are no reviews', async () => {
  const { container, getByRole } = render(<ReviewOverview totalReviews={0} sentimentBreakdown={{ positive: 0, negative: 0, neutral: 0 }} platformBreakdown={{ GooglePlay: 0, AppleStore: 0, ChromeExt: 0 }} />);
  expect(getByRole('region', { name: 'Review overview' })).toBeInTheDocument();
  expect((await axe(container)).violations).toEqual([]);
});
