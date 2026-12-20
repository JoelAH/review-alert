'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useDashboardUser } from './DashboardUserProvider';
import { AssistantRun, parseAssistantRun } from '@/lib/assistant/contract';

export default function AskReviews() {
  const user = useDashboardUser(), apps = user?.apps || [], scope = `${user?.uid}:${apps.map(app => app._id).join(',')}`;
  const [appId, setAppId] = useState(''), [question, setQuestion] = useState(''), [mode, setMode] = useState('investigate');
  const [includeDocuments, setIncludeDocuments] = useState(true), [run, setRun] = useState<AssistantRun | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [appVersion, setAppVersion] = useState(''), [dateFrom, setDateFrom] = useState(''), [dateTo, setDateTo] = useState('');
  const active = useRef<AbortController | null>(null), snapshot = useRef<{ body: string; requestId: string } | null>(null), generation = useRef(0);
  useEffect(() => { generation.current++; active.current?.abort(); active.current = null; snapshot.current = null;
    setRun(null); setError(''); setBusy(false); setAppId(''); }, [scope]);
  useEffect(() => () => { generation.current++; active.current?.abort(); }, []);
  async function perform(submit: boolean) {
    if (active.current || !appId || (submit && !question.trim())) return;
    const controller = new AbortController(), version = generation.current; active.current = controller; setBusy(true); setError('');
    const current = () => version === generation.current && !controller.signal.aborted;
    async function request(path: string, body?: unknown) {
      const response = await fetch(`/api/assistant/runs${path}`, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
        ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      if (!response.ok) throw new Error('Request unavailable');
      const result = parseAssistantRun(await response.json(), [appId]); if (!result) throw new Error('Invalid result'); return result;
    }
    const timeout = setTimeout(() => controller.abort(), 100000);
    try {
      let result = run;
      if (submit) {
        const filters = { ...(appVersion.trim() ? { appVersion: appVersion.trim() } : {}),
          ...(dateFrom ? { dateFrom: new Date(`${dateFrom}T00:00:00Z`).toISOString() } : {}),
          ...(dateTo ? { dateTo: new Date(`${dateTo}T23:59:59.999Z`).toISOString() } : {}) };
        const body = { appIds: [appId], question: question.trim(), mode, includeDocuments, filters }, identity = JSON.stringify(body);
        if (snapshot.current?.body !== identity) snapshot.current = { body: identity, requestId: crypto.randomUUID() };
        result = await request('', { ...body, requestId: snapshot.current.requestId });
      } else if (run) result = await request(`/${run.runId}`);
      if (!result) return;
      if (current()) setRun(result);
      for (let attempt = 0; attempt < 12 && ['queued', 'running'].includes(result.status); attempt++) {
        await new Promise<void>((resolve, reject) => {
          const abort = () => { clearTimeout(timer); reject(new Error('Stopped')); };
          const timer = setTimeout(() => { controller.signal.removeEventListener('abort', abort); resolve(); }, Math.min(8000, 1000 * 2 ** attempt));
          controller.signal.addEventListener('abort', abort, { once: true });
        });
        result = await request(`/${result.runId}`); if (current()) setRun(result);
      }
    } catch { if (version === generation.current) setError('Could not confirm the result. Check status or retry the same question; its request ID is preserved.'); }
    finally { clearTimeout(timeout); if (version === generation.current) { setBusy(false); active.current = null; } }
  }
  const change = () => { generation.current++; active.current?.abort(); active.current = null; setBusy(false); setRun(null); setError(''); };
  return <Stack spacing={3} sx={{ maxWidth: 880 }}>
    <Box><Typography variant="h3" component="h2" sx={{ mb: 1 }}>Start an investigation</Typography><Typography color="text.secondary">Choose an app and ask a question. Answers link back to your reviews and documents.</Typography></Box>
    {!apps.length && <Alert severity="info">Add an application before starting an investigation.</Alert>}
    <Stack component="form" spacing={2.5} sx={{ p: { xs: 2, sm: 3 }, border: '1px solid', borderColor: 'divider', borderRadius: '14px', bgcolor: 'background.paper' }} onSubmit={(event: FormEvent) => { event.preventDefault(); void perform(true); }}>
      <TextField select label="Application" value={appId} onChange={event => { change(); setAppId(event.target.value); }} required>
        {apps.map(app => <MenuItem key={String(app._id)} value={String(app._id)}>{app.appName || app.appId || 'App'}</MenuItem>)}
      </TextField>
      <TextField label="Question" multiline minRows={3} value={question} inputProps={{ maxLength: 1000 }} onChange={event => { change(); setQuestion(event.target.value); }} placeholder="What are the main login complaints?" required />
      <TextField label="App version (optional)" value={appVersion} inputProps={{ maxLength: 100 }} onChange={event => { change(); setAppVersion(event.target.value); }} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField type="date" label="Reviews from (optional)" InputLabelProps={{ shrink: true }} value={dateFrom} onChange={event => { change(); setDateFrom(event.target.value); }} />
        <TextField type="date" label="Reviews through (optional)" InputLabelProps={{ shrink: true }} value={dateTo} onChange={event => { change(); setDateTo(event.target.value); }} />
      </Stack>
      <TextField select label="What to produce" value={mode} onChange={event => { change(); setMode(event.target.value); }}>
        <MenuItem value="investigate">Cited investigation</MenuItem><MenuItem value="statistics">Stored-review statistics only</MenuItem>
      </TextField>
      <FormControlLabel control={<Checkbox checked={includeDocuments} disabled={mode === 'statistics'} onChange={event => { change(); setIncludeDocuments(event.target.checked); }} />} label="Consult uploaded product documents" />
      <Typography variant="body2" color="text.secondary">Dates default to the last 30 days. Investigation uses at most one query embedding and one answer call. Statistics-only mode makes no model calls.</Typography>
      <Stack direction="row" spacing={2}><Button type="submit" variant="contained" disabled={busy || !appId || !question.trim()}>{busy ? 'Investigating…' : 'Ask'}</Button>
        {run && <Button disabled={busy} onClick={() => void perform(false)}>Check status</Button>}</Stack>
      {run && !['queued', 'running'].includes(run.status) && <Button disabled={busy} onClick={() => {
        if (window.confirm('Start a fresh run? An investigation may make new AI calls.')) { snapshot.current = null; setRun(null); }
      }}>Start a fresh run</Button>}
    </Stack>
    {error && <Alert severity="error">{error}</Alert>}
    {run && !run.result && <Alert severity={['queued', 'running'].includes(run.status) ? 'info' : 'warning'}>{run.error || `Investigation ${run.status}.`}</Alert>}
    {run?.result && <Stack spacing={3} aria-live="polite">
      <Box><Typography variant="h6">Stored review count: {run.result.statistics.total}</Typography><Typography variant="body2">{run.result.statistics.corpus} {run.result.statistics.dateFrom.slice(0, 10)} to {run.result.statistics.dateTo.slice(0, 10)} (UTC).</Typography></Box>
      {run.result.insufficientEvidence && <Alert severity="warning">There is not enough reliable evidence for a complete answer.</Alert>}
      {run.result.claims.map((claim, index) => <Typography key={index}>{claim.text}{' '}{claim.evidenceIds.map(id => <Link key={id} href={`#assistant-${id}`} sx={{ ml: 1 }}>{id}</Link>)}</Typography>)}
      <Typography variant="body2" color="text.secondary">{run.result.limitation}</Typography>
      {run.result.evidence.length > 0 && <Typography variant="h6">Evidence</Typography>}
      {run.result.evidence.map(item => <Box component="section" id={`assistant-${item.id}`} key={item.id} sx={{ scrollMarginTop: 24 }}>
        <Typography fontWeight={700}>{item.id} · {item.kind === 'review' ? `Review ${item.reference.reviewId}` : item.reference.filename}</Typography>
        {item.reference.heading && <Typography variant="body2">{item.reference.heading}</Typography>}
        <Typography component="blockquote" sx={{ mx: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.text}</Typography>
      </Box>)}
    </Stack>}
  </Stack>;
}
