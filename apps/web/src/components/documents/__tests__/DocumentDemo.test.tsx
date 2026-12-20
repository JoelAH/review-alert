import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import DocumentDemo from '../DocumentDemo';
import { signInWithPopup } from 'firebase/auth';
import { firebaseAuth } from '@/lib/firebase/config';
jest.mock('firebase/auth', () => ({ GoogleAuthProvider: jest.fn(), signInWithPopup: jest.fn() }));
jest.mock('@/lib/firebase/config', () => ({ firebaseAuth: { authStateReady: jest.fn(async () => {}), currentUser: null } }));
const doc = { documentId: '11111111-1111-4111-8111-111111111111', appId: 'a'.repeat(24), filename: 'staging-login-notes.md', state: 'uploaded_unverified' };
beforeEach(() => { global.fetch = jest.fn(); (firebaseAuth as any).currentUser = null; });
it('does no work on page load and offers no embedding/search controls', () => {
  render(<DocumentDemo />);
  expect(global.fetch).not.toHaveBeenCalled(); expect(screen.getByText(/AI embedding and search are disabled/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /search|embed/i })).not.toBeInTheDocument();
});
it('prepares and extracts explicitly through the demo bridge with no polling', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ prepared: true }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ documents: [doc] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ chunked: 1 }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ documents: [{ ...doc, state: 'chunked' }] }) });
  render(<DocumentDemo />); fireEvent.click(screen.getByRole('button', { name: 'Prepare test app' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Extract sample text' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Extract sample text' }));
  await screen.findByText('staging-login-notes.md: chunked');
  expect((global.fetch as jest.Mock).mock.calls.every(([path]) => path === '/api/document-demo')).toBe(true);
  expect((global.fetch as jest.Mock).mock.calls.map(([, options]) => JSON.parse(options.body).action)).toEqual(['setup', 'status', 'extract', 'status']);
});
it('uses the demo-only session route rather than the normal database-writing login route', async () => {
  (signInWithPopup as jest.Mock).mockResolvedValue({ user: { getIdToken: async () => 'synthetic-id-token' } });
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ authenticated: true }) });
  render(<DocumentDemo />); fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
  await screen.findByText('Signed in for the local demo.');
  expect(global.fetch).toHaveBeenCalledWith('/api/document-demo', expect.objectContaining({ body: JSON.stringify({ action: 'login', idToken: 'synthetic-id-token' }), credentials: 'same-origin' }));
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
it('requires confirmation before cleanup and displays the safe waiting time', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ prepared: true }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ documents: [{ ...doc, state: 'cancel_requested' }] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ cleaned: false, waitingUntil: '2026-11-13T12:00:00Z' }) });
  jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<DocumentDemo />); fireEvent.click(screen.getByRole('button', { name: 'Prepare test app' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Clean up stored sample' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Clean up stored sample' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Clean up stored sample' })).toBeEnabled());
  expect(global.fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Clean up stored sample' }));
  await screen.findByText(/Cleanup is available after/); expect(global.fetch).toHaveBeenCalledTimes(3);
  jest.restoreAllMocks();
});
it('releases controls if the external Google popup never resolves', async () => {
  jest.useFakeTimers();
  try {
    (signInWithPopup as jest.Mock).mockReturnValue(new Promise(() => {}));
    render(<DocumentDemo />); fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(screen.getByRole('button', { name: 'Prepare test app' })).toBeDisabled();
    await act(async () => { jest.advanceTimersByTime(90000); });
    expect(screen.getByRole('button', { name: 'Prepare test app' })).toBeEnabled();
    expect(screen.getByText('Operation timed out. Refresh status before retrying.')).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});
it('explains missing demo authentication without calling subsequent setup/status operations', async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 401 });
  render(<DocumentDemo />); fireEvent.click(screen.getByRole('button', { name: 'Prepare test app' }));
  await screen.findByText(/Sign-in has not finished for this demo/);
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
it('finishes a persisted Firebase login through the real session route without another popup', async () => {
  const token = jest.fn(async () => 'synthetic-resumed-token'); (firebaseAuth as any).currentUser = { getIdToken: token };
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ authenticated: true }) });
  (signInWithPopup as jest.Mock).mockClear();
  render(<DocumentDemo />); fireEvent.click(screen.getByRole('button', { name: 'Finish existing Google sign-in' }));
  await screen.findByText('Signed in for the local demo.'); expect(token).toHaveBeenCalledWith(true);
  expect(signInWithPopup).not.toHaveBeenCalled();
  expect(global.fetch).toHaveBeenCalledWith('/api/document-demo', expect.objectContaining({ body: JSON.stringify({ action: 'login', idToken: 'synthetic-resumed-token' }) }));
});
it('requires a Firebase login before finishing, and shows a safe message for stale/foreign identities', async () => {
  render(<DocumentDemo />); fireEvent.click(screen.getByRole('button', { name: 'Finish existing Google sign-in' }));
  await screen.findByText(/No Google sign-in was found in this browser/); expect(global.fetch).not.toHaveBeenCalled();
  (firebaseAuth as any).currentUser = { getIdToken: async () => 'synthetic-token' };
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 403 });
  fireEvent.click(screen.getByRole('button', { name: 'Finish existing Google sign-in' }));
  await screen.findByText(/requires a fresh sign-in with the authorized Google account/);
});
