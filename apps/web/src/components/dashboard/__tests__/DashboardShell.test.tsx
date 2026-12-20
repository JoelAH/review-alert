import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import DashboardShell from '../DashboardShell';
const replace = jest.fn();
jest.mock('@/lib/services/quests', () => ({ QuestService: { fetchQuests: jest.fn(async () => ({ quests: [] })) } }));
jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard/feed', useRouter: () => ({ replace }) }));
jest.mock('@/lib/firebase/auth', () => ({ signOut: jest.fn(async () => undefined) }));
jest.mock('@/lib/services/auth', () => ({ signOutOfServer: jest.fn(async () => undefined) }));
const user = { uid: 'test', email: 'owner@example.com', apps: [] };
describe('Workspace navigation', () => {
  beforeEach(() => jest.clearAllMocks());
  it('keeps pilot links hidden until their individual flags are enabled', async () => {
    const { rerender } = render(<DashboardShell user={user}>Content</DashboardShell>);
    expect(screen.queryByRole('link', { name: 'Documents' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Search reviews' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ask your reviews' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reviews' })).toHaveAttribute('aria-current', 'page');
    rerender(<DashboardShell user={user} documentsEnabled semanticSearchEnabled assistantEnabled>Content</DashboardShell>);
    expect(screen.getByRole('link', { name: 'Documents' })).toHaveAttribute('href', '/dashboard/documents');
    expect(screen.getByRole('link', { name: 'Search reviews' })).toHaveAttribute('href', '/dashboard/search');
    expect(screen.getAllByRole('link', { name: 'Ask your reviews' })[0]).toHaveAttribute('href', '/dashboard/assistant');
    await act(async () => { await Promise.resolve(); });
  });
  it('retains both sign-out operations and redirects home', async () => {
    render(<DashboardShell user={user}>Content</DashboardShell>);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(require('@/lib/firebase/auth').signOut).toHaveBeenCalledTimes(1);
    expect(require('@/lib/services/auth').signOutOfServer).toHaveBeenCalledTimes(1);
  });
  it('isolates sample navigation and disables sign-out in the local preview', () => {
    render(<DashboardShell user={user} preview>Content</DashboardShell>);
    expect(screen.getByRole('link', { name: 'Reviews' })).toHaveAttribute('href', '/design-preview?view=feed');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled();
  });
});
