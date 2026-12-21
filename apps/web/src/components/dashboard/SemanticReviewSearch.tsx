'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Link, Paper, Stack, TextField, Typography } from '@mui/material';
import NextLink from 'next/link';
import { useDashboardUser } from './DashboardUserProvider';
import { parseSearchResponse, searchErrorMessage, SemanticSearchResponse } from '@/lib/search/contract';

export default function SemanticReviewSearch() {
  const user = useDashboardUser();
  const apps = (user?.apps || []).filter(app => /^[a-f\d]{24}$/i.test(String(app._id)));
  const scopeKey = `${user?.uid || ''}:${apps.map(app => String(app._id)).join(',')}`;
  const [appId, setAppId] = useState(''), [query, setQuery] = useState('');
  const [rating, setRating] = useState(''), [version, setVersion] = useState('');
  const [pending, setPending] = useState(false), [error, setError] = useState('');
  const [result, setResult] = useState<SemanticSearchResponse | null>(null);
  const active = useRef<AbortController | null>(null), generation = useRef(0);
  const invalidate = () => {
    generation.current++; active.current?.abort(); active.current = null;
    setPending(false); setResult(null); setError('');
  };
  useEffect(() => {
    invalidate(); setAppId('');
    // Only account/app identity changes invalidate the selected scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);
  useEffect(() => () => { generation.current++; active.current?.abort(); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (active.current || !query.trim() || !apps.some(app => String(app._id) === appId)) return;
    const controller = new AbortController(), current = ++generation.current;
    active.current = controller; setPending(true); setError(''); setResult(null);
    const timeout = window.setTimeout(() => controller.abort(), 33000);
    try {
      const response = await fetch('/api/reviews/search', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ query: query.trim(), appIds: [appId], filters: {
          ...(rating ? { rating: Number(rating) } : {}), ...(version.trim() ? { appVersion: version.trim() } : {}),
        } }),
      });
      if (current !== generation.current) return;
      if (!response.ok) { setError(searchErrorMessage(response.status)); return; }
      const parsed = parseSearchResponse(await response.json(), [appId]);
      if (current !== generation.current) return;
      if (!parsed) throw new Error('Unavailable');
      setResult(parsed);
    } catch {
      if (current === generation.current) setError('Search could not finish. Try again later.');
    } finally {
      window.clearTimeout(timeout);
      if (current === generation.current) { active.current = null; setPending(false); }
    }
  }

  if (!apps.length) return <Alert severity="info">Add an app in the Command Center before searching reviews.</Alert>;
  return <Stack spacing={3}>
    <Box>
      <Typography variant="h5" component="h2" gutterBottom>Search reviews by meaning</Typography>
      <Typography color="text.secondary">Describe the feedback you want to find, such as “the app freezes after login”.</Typography>
    </Box>
    <Paper component="form" onSubmit={submit} variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>
        <TextField select label="App" value={appId} required InputLabelProps={{ shrink: true }} SelectProps={{ native: true }} onChange={event => { invalidate(); setAppId(event.target.value); }}>
          <option value="">Choose an app</option>
          {apps.map(app => <option key={String(app._id)} value={String(app._id)}>{app.appName || app.appId || 'App'} ({app.store})</option>)}
        </TextField>
        <TextField label="Search question" value={query} required multiline minRows={2} inputProps={{ maxLength: 1000 }}
          onChange={event => { invalidate(); setQuery(event.target.value); }} helperText="Search runs only when you submit and uses your AI allowance." />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField select label="Rating" value={rating} fullWidth InputLabelProps={{ shrink: true }} SelectProps={{ native: true }} onChange={event => { invalidate(); setRating(event.target.value); }}>
            <option value="">All ratings</option>
            {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value} {value === 1 ? 'star' : 'stars'}</option>)}
          </TextField>
          <TextField label="App version (optional)" value={version} fullWidth inputProps={{ maxLength: 100 }}
            onChange={event => { invalidate(); setVersion(event.target.value); }} helperText="Exact version, when available on the review." />
        </Stack>
        <Button type="submit" variant="contained" disabled={pending || !query.trim() || !apps.some(app => String(app._id) === appId)}>
          {pending ? 'Searching…' : 'Search reviews'}
        </Button>
      </Stack>
    </Paper>
    <Box aria-live="polite" aria-busy={pending}>
      {pending && <Typography role="status">Finding similar reviews…</Typography>}
      {error && <Alert severity="error">{error}</Alert>}
      {result && <Stack spacing={2}>
        <Typography component="h3" variant="h6">{result.reviews.length ? `${result.reviews.length} ${result.reviews.length === 1 ? 'match' : 'matches'} shown` : 'No sufficiently relevant reviews found'}</Typography>
        <Alert severity="info">Results are ranked by similarity and may cover only some reviews. They are not exact complaint counts. No matches does not mean no complaints exist.</Alert>
        {result.reviews.map(review => <Paper key={review.reviewId} component="article" variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1}>
            <Typography variant="body2" color="text.secondary">{review.rating} / 5 stars · {new Date(review.date).toLocaleDateString()}{review.appVersion ? ` · Version ${review.appVersion}` : ''}</Typography>
            <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{review.text}</Typography>
            <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>Review ID: {review.reviewId}{review.source.reviewId ? ` · Store review: ${review.source.reviewId}` : ''}</Typography>
            <Stack direction="row" spacing={2}>
              <Link component={NextLink} href={`/dashboard/feed?reviewId=${review.reviewId}`}>Open feed</Link>
              {review.source.url && <Link href={review.source.url} target="_blank" rel="noopener noreferrer">View source</Link>}
            </Stack>
          </Stack>
        </Paper>)}
      </Stack>}
    </Box>
  </Stack>;
}
