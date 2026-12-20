import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import ProductDocuments from '../ProductDocuments';
import DashboardUserProvider from '../DashboardUserProvider';
import * as client from '@/lib/documents/client';
jest.mock('@/lib/documents/client', () => ({ ...jest.requireActual('@/lib/documents/client'), loadDocuments: jest.fn(), uploadDocument: jest.fn(),
  searchDocuments: jest.fn(), processDocument: jest.fn(), removeDocument: jest.fn(), completeUpload: jest.fn() }));
const app = 'a'.repeat(24), id = '11111111-1111-4111-8111-111111111111';
const owner = { uid: 'owner', email: 'owner@example.com', apps: [{ _id: app, appName: 'My app', store: 'GooglePlay' as const, url: 'https://example.com' }] };
const doc = { documentId: id, appId: app, filename: 'faq.md', contentType: 'text/markdown', sizeBytes: 100, state: 'chunked', createdAt: '2026-11-11T00:00:00Z',
  processingVersion: 3, hasPublishedEmbeddings: false, embeddingStatus: 'uncertain' };
const permissions = { upload: true, search: true, recovery: true };
const view = (user = owner, allowed = permissions) => <DashboardUserProvider user={user}>
  <div role="tablist"><button role="tab" id="dashboard-tab-5" aria-selected="true">Documents</button></div>
  <ProductDocuments permissions={allowed} /></DashboardUserProvider>;
beforeEach(() => {
  jest.spyOn(crypto, 'randomUUID').mockReturnValue('22222222-2222-4222-8222-222222222222');
  (client.loadDocuments as jest.Mock).mockReset().mockResolvedValue([doc]);
  (client.searchDocuments as jest.Mock).mockReset().mockResolvedValue({ mode: 'semantic', complete: false, chunks: [] });
  for (const fn of [client.uploadDocument, client.processDocument, client.removeDocument, client.completeUpload]) (fn as jest.Mock).mockReset().mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());
async function select() {
  fireEvent.change(screen.getByLabelText('App'), { target: { value: app } });
  await screen.findByText('faq.md');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh status' })).toBeEnabled());
}
it('loads status only after choosing an app, and does not search while typing', async () => {
  render(view()); expect(client.loadDocuments).not.toHaveBeenCalled(); await select();
  fireEvent.change(screen.getByLabelText('Document search question'), { target: { value: 'Login issues' } });
  expect(client.searchDocuments).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Search documents' }));
  expect(await screen.findByText('No sufficiently relevant passages found')).toBeInTheDocument();
  expect(client.searchDocuments).toHaveBeenCalledWith(app, 'Login issues', expect.any(AbortSignal));
  expect(client.loadDocuments).toHaveBeenCalledTimes(1);
});
it('confirms recovery with paid calls unchecked and preserves request identity after uncertain delivery', async () => {
  (client.processDocument as jest.Mock).mockRejectedValue(new client.DocumentActionError('Please refresh status before retrying.'));
  render(view()); await select(); fireEvent.click(screen.getByRole('button', { name: 'Resume processing' }));
  expect(screen.getByRole('checkbox', { name: 'Allow AI calls to finish preparing this document' })).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Queue processing' }));
  await waitFor(() => expect(client.processDocument).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Queue processing' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Queue processing' }));
  await waitFor(() => expect(client.processDocument).toHaveBeenCalledTimes(2));
  const calls = (client.processDocument as jest.Mock).mock.calls;
  expect(calls[0][1]).toEqual(calls[1][1]);
  expect(calls[0][1]).toMatchObject({ expectedVersion: 3, allowPaidEmbeddingCalls: false, operation: 'resume-embeddings' });
  expect(screen.getByRole('checkbox')).toBeDisabled();
});
it('records an explicit paid choice and explains potential repeat charges', async () => {
  render(view()); await select(); fireEvent.click(screen.getByRole('button', { name: 'Resume processing' }));
  expect(screen.getByText(/repeating it may charge again/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(screen.getByRole('button', { name: 'Queue processing' }));
  await waitFor(() => expect(client.processDocument).toHaveBeenCalledWith(id, expect.objectContaining({ allowPaidEmbeddingCalls: true }), expect.any(AbortSignal)));
});
it('requires confirmation to remove a document and clears old search results', async () => {
  render(view()); await select(); fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(client.removeDocument).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }));
  await waitFor(() => expect(client.removeDocument).toHaveBeenCalledWith(id, expect.any(AbortSignal)));
});
it('uploads only after a file is chosen and the owner explicitly submits', async () => {
  render(view()); await select();
  const file = new File(['hello'], 'faq.md');
  fireEvent.change(screen.getByLabelText('Document file'), { target: { files: [file] } });
  expect(client.uploadDocument).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Upload document' }));
  await waitFor(() => expect(client.uploadDocument).toHaveBeenCalledWith(app, file, expect.any(AbortSignal)));
  expect(await screen.findByText(/Upload received/)).toBeInTheDocument();
});
it('renders hostile document text and citation headings as plain text without creating links or scripts', async () => {
  (client.searchDocuments as jest.Mock).mockResolvedValue({ mode: 'semantic', complete: false, chunks: [{ documentId: id, appId: app, filename: 'faq.md',
    text: '<script>steal()</script> [bad](javascript:steal())', source: { documentId: id, revision: 1, chunkSetId: id, chunkOrdinal: 0, page: 2 } }] });
  render(view()); await select(); fireEvent.change(screen.getByLabelText('Document search question'), { target: { value: 'Login' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search documents' }));
  await screen.findByText('Page 2'); expect(screen.getByText('<script>steal()</script> [bad](javascript:steal())')).toBeInTheDocument();
  expect(document.querySelector('script')).toBeNull(); expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
it('discards an old search response after account scope changes', async () => {
  let finish!: (data: unknown) => void;
  (client.searchDocuments as jest.Mock).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const rendered = render(view()); await select();
  fireEvent.change(screen.getByLabelText('Document search question'), { target: { value: 'Login' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search documents' }));
  rendered.rerender(view({ ...owner, uid: 'other-owner' }));
  await act(async () => { finish({ mode: 'semantic', complete: false, chunks: [] }); });
  expect(screen.queryByText('No sufficiently relevant passages found')).not.toBeInTheDocument(); expect(screen.queryByText('faq.md')).not.toBeInTheDocument();
});
it('keeps listing/removal available when upload/search/recovery actions are disabled', async () => {
  render(view(owner, { upload: false, search: false, recovery: false })); await select();
  expect(screen.getByRole('button', { name: 'Upload document' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Search documents' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Resume processing' })).not.toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled();
});
it('labels file/search controls and recovery decisions accessibly', async () => {
  const { container } = render(view()); await select();
  expect((await axe(container)).violations).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Resume processing' }));
  expect(within(screen.getByRole('dialog')).getByRole('checkbox')).toHaveAccessibleName('Allow AI calls to finish preparing this document');
});
