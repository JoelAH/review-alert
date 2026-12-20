'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Paper, Stack, TextField, Typography } from '@mui/material';
import { useDashboardUser } from './DashboardUserProvider';
import { documentError, DocumentSearch, fileMetadata, ProcessingRequest, ProductDocument } from '@/lib/documents/contract';
import * as documents from '@/lib/documents/client';

type Permissions = { upload: boolean; search: boolean; recovery: boolean };
type Decision = { doc: ProductDocument; request?: ProcessingRequest; attempted: boolean };
function status(doc: ProductDocument) {
  if (['cancel_requested', 'cancelled'].includes(doc.state)) return 'Removed from search';
  if (doc.hasPublishedEmbeddings) return doc.embeddingStatus === 'embedded' ? 'Ready for search' : 'Ready · processing update';
  if (doc.embeddingStatus === 'approval_required') return 'AI permission needed';
  if (doc.embeddingStatus === 'uncertain') return 'Check before retrying';
  if (doc.state === 'extraction_failed' || doc.state === 'failed' || doc.embeddingStatus === 'failed') return 'Needs attention';
  if (doc.state === 'pending_upload') return 'Upload not completed';
  if (doc.state === 'validating') return 'Checking upload';
  if (doc.state === 'extracting') return 'Reading document';
  return 'Waiting for processing';
}
export default function ProductDocuments({ permissions }: { permissions: Permissions }) {
  const user = useDashboardUser(), apps = (user?.apps || []).filter(app => /^[a-f\d]{24}$/.test(String(app._id)));
  const scope = `${user?.uid || ''}:${apps.map(app => String(app._id)).join(',')}`;
  const [appId, setAppId] = useState(''), [file, setFile] = useState<File | null>(null), [fileKey, setFileKey] = useState(0);
  const [rows, setRows] = useState<ProductDocument[]>([]), [query, setQuery] = useState(''), [results, setResults] = useState<DocumentSearch | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [decision, setDecision] = useState<Decision | null>(null);
  const generation = useRef(0), active = useRef<AbortController | null>(null);
  const invalidate = useCallback(() => {
    generation.current++; active.current?.abort(); active.current = null;
    setBusy(false); setRows([]); setResults(null); setError(''); setNotice(''); setDecision(null); setFile(null); setFileKey(k => k + 1);
  }, []);
  useEffect(() => { invalidate(); setAppId(''); }, [scope, invalidate]);
  useEffect(() => () => { generation.current++; active.current?.abort(); }, []);
  const run = useCallback(async (work: (signal: AbortSignal, current: () => boolean) => Promise<void>) => {
    if (active.current) return;
    const controller = new AbortController(), version = ++generation.current;
    active.current = controller; setBusy(true); setError(''); setNotice('');
    const current = () => version === generation.current;
    const timer = window.setTimeout(() => controller.abort(), 90000);
    try { await work(controller.signal, current); }
    catch (failure) {
      if (current()) setError(failure instanceof documents.DocumentActionError ? failure.message : documentError(503));
    } finally {
      window.clearTimeout(timer);
      if (current()) { active.current = null; setBusy(false); }
    }
  }, []);
  const refresh = useCallback(() => run(async (signal, current) => {
    const data = await documents.loadDocuments(appId, signal); if (current()) { setRows(data); setResults(null); }
  }), [appId, run]);
  useEffect(() => { if (appId) void refresh(); }, [appId, refresh]);
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || !fileMetadata(file.name, file.size)) { setError('Choose a PDF, TXT or Markdown file between 1 byte and 5 MiB.'); return; }
    await run(async (signal, current) => {
      setResults(null);
      try { await documents.uploadDocument(appId, file, signal); }
      catch (failure) {
        // A grant or completion can have committed even if the response was lost.
        // Never auto-upload again. Expose the draft through the ordinary listing.
        if (!signal.aborted) { const data = await documents.loadDocuments(appId, signal); if (current()) setRows(data); }
        throw failure;
      }
      const data = await documents.loadDocuments(appId, signal);
      if (current()) { setRows(data); setFile(null); setFileKey(k => k + 1); setNotice('Upload received. Processing runs in the background and may take a few hours. Refresh status to check progress.'); }
    });
  }
  async function search(event: FormEvent) {
    event.preventDefault(); setResults(null);
    await run(async (signal, current) => { const data = await documents.searchDocuments(appId, query.trim(), signal); if (current()) setResults(data); });
  }
  function openProcess(doc: ProductDocument) {
    const operation = doc.state === 'extraction_failed' ? 'retry-extraction' : doc.hasPublishedEmbeddings || doc.embeddingStatus === 'embedded' ? 'reindex' : 'resume-embeddings';
    setDecision({ doc, attempted: false, request: { requestId: crypto.randomUUID(), expectedVersion: doc.processingVersion, operation, allowPaidEmbeddingCalls: false } });
  }
  async function confirm() {
    if (!decision) return;
    const intent = decision;
    setDecision({ ...intent, attempted: true });
    await run(async (signal, current) => {
      if (intent.request) await documents.processDocument(intent.doc.documentId, intent.request, signal);
      else await documents.removeDocument(intent.doc.documentId, signal);
      if (!current()) return;
      setResults(null); setDecision(null);
      const data = await documents.loadDocuments(appId, signal);
      if (current()) {
        setRows(data); setNotice(intent.request ? intent.request.allowPaidEmbeddingCalls
          ? 'Processing queued. Missing embeddings may use your AI allowance, within your limits.'
          : 'Processing queued using saved results only. We will pause if an AI call needs your permission.' : 'Document removed from search. Stored files and derived data will be cleaned up in the background.');
      }
    });
  }
  if (!apps.length) return <Alert severity="info">Add an app in the Command Center before uploading documents.</Alert>;
  const validApp = apps.some(app => String(app._id) === appId);
  return <Stack spacing={3} aria-label="Product documents">
    <Box><Typography variant="h3" component="h2" gutterBottom>Your product knowledge</Typography>
      <Typography color="text.secondary">Add release notes, FAQs and known issues to help investigate customer feedback.</Typography></Box>
    <TextField select label="App" value={appId} disabled={busy} InputLabelProps={{ shrink: true }} SelectProps={{ native: true }}
      onChange={e => { invalidate(); setAppId(e.target.value); setQuery(''); }}>
      <option value="">Choose an app</option>{apps.map(app => <option key={String(app._id)} value={String(app._id)}>{app.appName || app.appId || 'App'} ({app.store})</option>)}
    </TextField>
    {error && <Alert severity="error">{error}</Alert>}{notice && <Alert severity="success">{notice}</Alert>}
    {validApp && <>
      <Paper component="form" onSubmit={upload} variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}><Stack spacing={2}>
        <Typography component="h3" variant="h6">Upload a document</Typography>
        <TextField key={fileKey} label="Document file" type="file" disabled={busy || !permissions.upload} InputLabelProps={{ shrink: true }}
          inputProps={{ accept: '.pdf,.txt,.md', 'aria-describedby': 'document-file-help' }} onChange={e => setFile((e.target as HTMLInputElement).files?.[0] || null)} />
        <Typography id="document-file-help" variant="body2" color="text.secondary">PDF, TXT or Markdown, up to 5 MiB. PDFs need selectable text. Files stay private. Processing uses your AI allowance when enabled.</Typography>
        <Button type="submit" variant="contained" disabled={busy || !file || !permissions.upload}>Upload document</Button>
        {!permissions.upload && <Alert severity="info">New uploads are not enabled for this pilot yet. You can still view or remove existing documents.</Alert>}
      </Stack></Paper>
      <Stack spacing={2} aria-busy={busy}>
        <Stack direction="row" justifyContent="space-between" alignItems="center"><Typography variant="h6" component="h3">Your documents</Typography>
          <Button disabled={busy} onClick={() => void refresh()}>Refresh status</Button></Stack>
        {busy && <Typography role="status">Working…</Typography>}
        {!rows.length && !busy && <Typography>No documents for this app yet.</Typography>}
        {rows.map(doc => <Paper component="article" key={doc.documentId} variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}><Stack spacing={1}>
          <Typography component="h4" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{doc.filename}</Typography>
          <Box><Chip label={status(doc)} size="small" color={doc.hasPublishedEmbeddings ? 'success' : 'default'} /></Box>
          <Typography variant="body2" color="text.secondary">{(doc.sizeBytes / 1024).toFixed(1)} KiB · Added {new Date(doc.createdAt).toLocaleDateString()}</Typography>
          {doc.embeddingStatus === 'approval_required' && <Typography variant="body2">Saved results are incomplete. You can allow AI calls to prepare the remaining text.</Typography>}
          <Stack direction="row" flexWrap="wrap" gap={1}>
            {doc.state === 'pending_upload' && permissions.upload && <Button disabled={busy} onClick={() => void run(async (signal, current) => {
              await documents.completeUpload(doc.documentId, signal); const data = await documents.loadDocuments(appId, signal); if (current()) setRows(data);
            })}>Finish upload</Button>}
            {permissions.recovery && doc.processingVersion < 100 && ['chunked', 'extraction_failed'].includes(doc.state) &&
              !['leased', 'calling'].includes(doc.embeddingStatus || '') && <Button disabled={busy} onClick={() => openProcess(doc)}>
                {doc.state === 'extraction_failed' ? 'Retry processing' : doc.hasPublishedEmbeddings ? 'Reindex document' : 'Resume processing'}</Button>}
            {!['cancel_requested', 'cancelled'].includes(doc.state) && <Button color="error" disabled={busy} onClick={() => setDecision({ doc, attempted: false })}>Remove</Button>}
          </Stack>
        </Stack></Paper>)}
      </Stack>
      <Paper component="form" onSubmit={search} variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}><Stack spacing={2}>
        <Typography component="h3" variant="h6">Search documents by meaning</Typography>
        <TextField label="Document search question" value={query} multiline minRows={2} inputProps={{ maxLength: 1000 }} disabled={busy || !permissions.search}
          onChange={e => { setQuery(e.target.value); setResults(null); }} helperText="Runs only when submitted and may use your AI allowance." />
        <Button type="submit" variant="contained" disabled={busy || !permissions.search || !query.trim()}>Search documents</Button>
        {!permissions.search && <Alert severity="info">Document search is not enabled for this pilot yet.</Alert>}
      </Stack></Paper>
      <Box aria-live="polite">{results && <Stack spacing={2}>
        <Typography component="h3" variant="h6">{results.chunks.length ? 'Matching passages' : 'No sufficiently relevant passages found'}</Typography>
        <Alert severity="info">These are selected source passages, not a generated answer or a complete list. No matches does not prove the information is absent.</Alert>
        {results.chunks.map(hit => <Paper component="article" key={`${hit.documentId}:${hit.source.chunkSetId}:${hit.source.chunkOrdinal}`} variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
          <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{hit.filename}</Typography>
          <Typography variant="body2" color="text.secondary">{hit.source.page ? `Page ${hit.source.page}` : hit.source.heading || `Passage ${hit.source.chunkOrdinal + 1}`}</Typography>
          <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', mt: 1 }}>{hit.text}</Typography>
        </Paper>)}
      </Stack>}</Box>
    </>}
    <Dialog open={!!decision} onClose={busy ? undefined : () => setDecision(null)} aria-labelledby="document-decision-title" fullWidth maxWidth="sm">
      <DialogTitle id="document-decision-title">{decision?.request ? 'Process this document?' : 'Remove this document?'}</DialogTitle>
      <DialogContent><Stack spacing={2}>
        {error && <Alert severity="error">{error}</Alert>}
        <Typography sx={{ overflowWrap: 'anywhere' }}>{decision?.doc.filename}</Typography>
        {decision?.request ? <>
          <Typography>By default we reuse saved results and pause if an AI call is needed.</Typography>
          <FormControlLabel label="Allow AI calls to finish preparing this document" control={<Checkbox checked={decision.request.allowPaidEmbeddingCalls}
            disabled={busy || decision.attempted} onChange={e => setDecision({ ...decision, request: { ...decision.request!, requestId: crypto.randomUUID(), allowPaidEmbeddingCalls: e.target.checked } })} />} />
          <Typography variant="body2" color="text.secondary">AI calls use your allowance. If an earlier call lost its result, repeating it may charge again. Your existing limits still apply.</Typography>
          {decision.attempted && error && <Typography variant="body2">Retry sends the same request. Close and refresh status before changing your choice.</Typography>}
        </> : <Typography>This stops the document being used for search. Its file and processed data are cleaned up in the background.</Typography>}
      </Stack></DialogContent>
      <DialogActions><Button disabled={busy} onClick={() => setDecision(null)}>Close</Button>
        <Button disabled={busy} onClick={() => void confirm()} color={decision?.request ? 'primary' : 'error'} variant="contained">{decision?.request ? 'Queue processing' : 'Confirm removal'}</Button></DialogActions>
    </Dialog>
  </Stack>;
}
