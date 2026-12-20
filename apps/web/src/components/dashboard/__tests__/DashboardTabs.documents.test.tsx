import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import DashboardTabs from '../DashboardTabs';
const push = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard/documents', useRouter: () => ({ push }) }));
jest.mock('@/lib/services/quests', () => ({ QuestService: { fetchQuests: jest.fn() } }));
it('keeps document route selection correct when review search is hidden', () => {
  render(<DashboardTabs user={null} documentsEnabled semanticSearchEnabled={false} />);
  const tab = screen.getByRole('tab', { name: 'Documents' }); expect(tab).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByRole('tab', { name: 'Feed' })); expect(push).toHaveBeenCalledWith('/dashboard/feed');
  expect(screen.queryByRole('tab', { name: 'Search reviews' })).not.toBeInTheDocument();
});
it('does not expose documents navigation while its pilot flag is off', () => {
  render(<DashboardTabs user={null} />); expect(screen.queryByRole('tab', { name: 'Documents' })).not.toBeInTheDocument();
});
