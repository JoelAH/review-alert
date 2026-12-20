'use client';
// Local-only visual fixture. The route is unavailable in production.
import { useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { RefreshRounded } from '@mui/icons-material';
import DashboardShell from './DashboardShell';
import DashboardUserProvider from './DashboardUserProvider';
import ReviewOverview from './ReviewOverview';
import ReviewCard from './ReviewCard';
import { createQuestButtonStyles } from './CreateQuestButton';
import ReviewFilters from './ReviewFilters';
import AskReviews from './AskReviews';
import ProductDocuments from './ProductDocuments';
import { ReviewFiltersProps } from './types';
import { Review, ReviewSentiment, ReviewQuest, ReviewPriority } from '@/lib/models/client/review';
const app = { _id: '000000000000000000000001', appId: 'com.example.daylight', appName: 'Daylight Planner', store: 'GooglePlay' as const, url: 'https://example.com' };
const user = { uid: 'design-preview', email: 'hello@example.com', apps: [app] };
const reviews: Review[] = [
  { _id: 'sample-1', user: user.uid, appId: app._id, name: 'Alex M.', date: '2026-12-11T12:00:00Z', rating: 2, sentiment: ReviewSentiment.NEGATIVE, quest: ReviewQuest.BUG, priority: ReviewPriority.HIGH, comment: 'I love using Daylight to plan my week, but the latest update gets stuck on the login screen. Closing and reopening the app works sometimes. Please take a look!' },
  { _id: 'sample-2', user: user.uid, appId: app._id, name: 'Taylor R.', date: '2026-12-10T12:00:00Z', rating: 5, sentiment: ReviewSentiment.POSITIVE, quest: ReviewQuest.FEATURE_REQUEST, priority: ReviewPriority.LOW, comment: 'Finally, a planner that feels simple. The weekly view helps me stay focused without all the noise. A home screen widget would make this even better.' },
  { _id: 'sample-3', user: user.uid, appId: app._id, name: 'Jordan K.', date: '2026-12-09T12:00:00Z', rating: 3, sentiment: ReviewSentiment.NEUTRAL, quest: ReviewQuest.PRICING, priority: ReviewPriority.MEDIUM, comment: 'The reminders are helpful. I would like to understand which features are included in the free plan before starting a subscription.' },
];
export default function DashboardPreview({ view }: { view: string }) {
  const [actionNotice, setActionNotice] = useState('');
  const [filters, setFilters] = useState<ReviewFiltersProps['filters']>({});
  const supported = ['feed', 'documents', 'assistant', 'quests', 'search', 'progress', 'command-center'];
  const active = supported.includes(view) ? view : 'feed';
  const shown = reviews.filter(review => (!filters.search || review.comment.toLowerCase().includes(filters.search.toLowerCase())) && (!filters.rating || review.rating === filters.rating) && (!filters.sentiment || review.sentiment === filters.sentiment) && (!filters.quest || review.quest === filters.quest) && (!filters.platform || filters.platform === app.store));
  return <DashboardUserProvider user={user}><DashboardShell user={user} semanticSearchEnabled documentsEnabled assistantEnabled preview activePath={`/dashboard/${active}`}>
    {!['feed', 'documents', 'assistant'].includes(active) ? <Box sx={{ p: 3, border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper' }}><Typography>This area now uses the shared workspace layout. Its live content requires your signed-in dashboard; no sample actions run here.</Typography></Box> : active !== 'feed' ? <Box><Typography color="text.secondary" sx={{ mb: 2 }}>Read-only form preview. Return to Reviews to try the sample filters.</Typography><Box component="fieldset" disabled sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>{active === 'assistant' ? <AskReviews /> : <ProductDocuments permissions={{ upload: false, search: false, recovery: false }} />}</Box></Box> : <>
      <ReviewOverview totalReviews={3} sentimentBreakdown={{ positive: 1, negative: 1, neutral: 1 }} platformBreakdown={{ GooglePlay: 3, AppleStore: 0, ChromeExt: 0 }} questBreakdown={{ bug: 1, featureRequest: 1, pricing: 1, ui: 0, performance: 0, onboarding: 0, other: 0 }} />
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}><Box><Typography component="h2" variant="h3">Latest feedback</Typography><Typography variant="body2" color="text.secondary">{shown.length} sample reviews</Typography></Box><Button variant="outlined" size="small" startIcon={<RefreshRounded />} onClick={() => setFilters({})}>Reset preview</Button></Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '264px minmax(0, 1fr)' }, gap: 3, alignItems: 'start' }}>
        <ReviewFilters filters={filters} apps={[app]} onFiltersChange={setFilters} />
        <Stack spacing={2}>{shown.map(review => <ReviewCard key={review._id} review={review} appName={app.appName} platform={app.store} actionsDisabled />)}{!shown.length && <Box sx={{ p: 4, border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}><Typography>No sample reviews match these filters.</Typography><Button onClick={() => setFilters({})}>Clear filters</Button></Box>}</Stack>
      </Box>
      <Box sx={{ mt: 3, p: 2, border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Style check · this sample button uses the real quest action styling. It creates no task.</Typography>
        <Button sx={createQuestButtonStyles} variant="outlined" size="small" onClick={() => setActionNotice('Preview only — no task created.')}>Create Quest</Button>
        {actionNotice && <Typography role="status" variant="body2" sx={{ mt: 1 }}>{actionNotice}</Typography>}
      </Box>
    </>}
  </DashboardShell></DashboardUserProvider>;
}
