import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { axe } from 'jest-axe';
import ReviewOverview from '../ReviewOverview';
import { workspaceTheme } from '../workspace-theme';
const data = { totalReviews: 10, sentimentBreakdown: { positive: 6, negative: 3, neutral: 1 }, platformBreakdown: { GooglePlay: 5, AppleStore: 3, ChromeExt: 2 }, questBreakdown: { bug: 3, featureRequest: 2, ui: 0, performance: 0, pricing: 1, onboarding: 0, other: 4 } };
function mount(props = data) { return render(<ThemeProvider theme={workspaceTheme}><ReviewOverview {...props} /></ThemeProvider>); }
describe('Review overview', () => {
  it('shows source totals, sentiments and calculated percentages', () => {
    mount(); const region = screen.getByRole('region', { name: 'Review overview' });
    expect(within(region).getByText('10')).toBeInTheDocument();
    expect(within(region).getByText('Positive')).toBeInTheDocument();
    expect(within(region).getByText('60.0%')).toBeInTheDocument();
    expect(within(region).getByText('30.0%')).toBeInTheDocument();
    expect(within(region).getByText('10.0%')).toBeInTheDocument();
    expect(within(region).getByText('Google Play').parentElement).toHaveTextContent('Google Play 5');
    expect(within(region).getByText('App Store').parentElement).toHaveTextContent('App Store 3');
    expect(within(region).getByText('Chrome Web Store').parentElement).toHaveTextContent('Chrome Web Store 2');
    expect(within(region).getByText('Bug reports · 3')).toBeInTheDocument();
  });
  it('handles zero reviews and optional topics without invalid numbers', () => {
    const { container } = render(<ReviewOverview totalReviews={0} sentimentBreakdown={{ positive: 0, negative: 0, neutral: 0 }} platformBreakdown={{ GooglePlay: 0, AppleStore: 0, ChromeExt: 0 }} />);
    expect(container).not.toHaveTextContent(/NaN|Infinity/); expect(screen.getAllByText('0.0%')).toHaveLength(3);
    expect(screen.queryByLabelText('Review topics')).not.toBeInTheDocument();
  });
  it('keeps overview accessible without introducing a second page heading', async () => {
    const { container } = mount(); expect(container.querySelector('h1')).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });
});
