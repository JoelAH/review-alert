import { render, screen, fireEvent } from '@testing-library/react';
import AskReviews from '../AskReviews';
jest.mock('../DashboardUserProvider', () => ({ useDashboardUser: () => ({ uid: 'owner', apps: [{ _id: 'a'.repeat(24), appId: 'Sample app' }] }) }));
beforeEach(() => { global.fetch = jest.fn(); Object.defineProperty(window.crypto, 'randomUUID', { value: () => '11111111-1111-4111-8111-111111111111', configurable: true }); });
const completed = { runId: 'b'.repeat(64), status: 'completed', result: { insufficientEvidence: true, claims: [], evidence: [],
  statistics: { total: 3, dateFrom: '2026-11-01T00:00:00Z', dateTo: '2026-12-01T00:00:00Z' } } };
it('makes no calls on load and explains the difference between counts and investigation', () => {
  render(<AskReviews />); expect(global.fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/Statistics-only mode makes no model calls/)).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
});
it('submits only after user action and renders database statistics separately from insufficient evidence', async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => completed }); render(<AskReviews />);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Application' })); fireEvent.click(await screen.findByRole('option', { name: 'Sample app' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Question/ }), { target: { value: 'What fails at login?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  await screen.findByText('Stored review count: 3'); expect(screen.getByText(/not enough reliable evidence/)).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(1); const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(body.appIds).toEqual(['a'.repeat(24)]); expect(body).not.toHaveProperty('tenantId');
});
