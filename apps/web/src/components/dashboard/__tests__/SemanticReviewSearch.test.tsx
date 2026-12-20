import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import DashboardUserProvider from '../DashboardUserProvider';
import SemanticReviewSearch from '../SemanticReviewSearch';

expect.extend(toHaveNoViolations);
const app = '507f1f77bcf86cd799439012', otherApp = '507f1f77bcf86cd799439014', reviewId = '507f1f77bcf86cd799439013';
const user = { uid: 'owner', email: 'owner@example.com', apps: [
  { _id: app, appName: 'My app', store: 'GooglePlay' as const, url: 'https://play.google.com/test' },
  { _id: otherApp, appName: 'Other app', store: 'AppleStore' as const, url: 'https://apps.apple.com/test' },
] };
const data = { mode: 'semantic', complete: false, reviews: [{ reviewId, appId: app, text: '<script>untrusted review</script>',
  rating: 1, date: '2026-11-10T10:00:00Z', source: { store: 'GooglePlay', url: 'https://play.google.com/test' } }] };
const success = (body: unknown = data) => ({ ok: true, json: async () => body });
function view(owner = user) { return <DashboardUserProvider user={owner}><SemanticReviewSearch /></DashboardUserProvider>; }
function fill() {
  fireEvent.change(screen.getByLabelText(/^App\s*\*/), { target: { value: app } });
  fireEvent.change(screen.getByLabelText(/^Search question/), { target: { value: 'Login freezes' } });
}
beforeEach(() => { global.fetch = jest.fn().mockResolvedValue(success()); });

it('does not search while typing; sends internal app IDs and explicit metadata only on submit', async () => {
  render(view()); fill();
  fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('App version (optional)'), { target: { value: '2.4' } });
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  expect(await screen.findByText('1 match shown')).toBeInTheDocument();
  const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe('/api/reviews/search'); expect(options.credentials).toBe('same-origin');
  expect(JSON.parse(options.body)).toEqual({ query: 'Login freezes', appIds: [app], filters: { rating: 1, appVersion: '2.4' } });
  expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
  expect(screen.getByText(data.reviews[0].text)).toBeInTheDocument();
  expect(document.querySelector('script')).toBeNull();
  expect(screen.getByRole('link', { name: 'Open feed' })).toHaveAttribute('href', `/dashboard/feed?reviewId=${reviewId}`);
  expect(screen.getByRole('link', { name: 'View source' })).toHaveAttribute('rel', 'noopener noreferrer');
});
it('requires both an app and a nonblank question', () => {
  render(view()); expect(screen.getByRole('button', { name: 'Search reviews' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/^Search question/), { target: { value: '  ' } });
  fireEvent.change(screen.getByLabelText(/^App\s*\*/), { target: { value: app } });
  expect(screen.getByRole('button', { name: 'Search reviews' })).toBeDisabled();
});
it('explains setup for accounts with no apps', () => {
  render(view({ ...user, apps: [] })); expect(screen.getByText(/Add an app in the Command Center/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Search reviews' })).not.toBeInTheDocument();
});
it('shows loading and prevents duplicate submissions', async () => {
  let finish!: (value: unknown) => void;
  (global.fetch as jest.Mock).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(view()); fill(); fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  expect(screen.getByRole('status')).toHaveTextContent('Finding similar reviews');
  expect(screen.getByRole('button', { name: 'Searching…' })).toBeDisabled();
  await act(async () => { finish(success()); });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
it('shows an honest empty state rather than inferring exact counts', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(success({ ...data, reviews: [] }));
  render(view()); fill(); fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  expect(await screen.findByText('No sufficiently relevant reviews found')).toBeInTheDocument();
  expect(screen.getByText(/They are not exact complaint counts/)).toBeInTheDocument();
});
it.each([401, 403, 429, 503])('shows a safe actionable error for status %s', async status => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status, json: async () => ({ message: 'private upstream error' }) });
  render(view()); fill(); fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  expect(await screen.findByRole('alert')).not.toHaveTextContent('private');
  expect(screen.queryByText('1 match shown')).not.toBeInTheDocument();
});
it('clears prior results when filters change, without automatic paid searches', async () => {
  render(view()); fill(); fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  await screen.findByText('1 match shown');
  fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '2' } });
  expect(screen.queryByText('1 match shown')).not.toBeInTheDocument(); expect(global.fetch).toHaveBeenCalledTimes(1);
});
it('discards late results when the selected app changes during a request', async () => {
  let finish!: (value: unknown) => void;
  (global.fetch as jest.Mock).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(view()); fill(); fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  const signal = (global.fetch as jest.Mock).mock.calls[0][1].signal;
  fireEvent.change(screen.getByLabelText(/^App\s*\*/), { target: { value: otherApp } });
  expect(signal.aborted).toBe(true);
  await act(async () => { finish(success()); });
  expect(screen.queryByText('1 match shown')).not.toBeInTheDocument();
});
it('clears results when account/app ownership context changes', async () => {
  const { rerender } = render(view()); fill(); fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  await screen.findByText('1 match shown'); rerender(view({ ...user, uid: 'another-owner' }));
  await waitFor(() => expect(screen.queryByText('1 match shown')).not.toBeInTheDocument());
});
it('rejects out-of-scope responses and never creates unsafe source links', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce(success({ ...data, reviews: [{ ...data.reviews[0], appId: otherApp }] }));
  render(view()); fill(); fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Search could not finish');
  (global.fetch as jest.Mock).mockResolvedValueOnce(success({ ...data, reviews: [{ ...data.reviews[0], source: { store: 'GooglePlay', url: 'javascript:alert(1)' } }] }));
  fireEvent.click(screen.getByRole('button', { name: 'Search reviews' }));
  await screen.findByText('1 match shown'); expect(screen.queryByRole('link', { name: 'View source' })).toBeNull();
});
it('has labeled controls and no detected initial accessibility violations', async () => {
  const { container } = render(view()); expect(await axe(container)).toHaveNoViolations();
});
