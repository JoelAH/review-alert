'use client';
import React from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { ReviewOverviewProps } from './types';

const ReviewOverview: React.FC<ReviewOverviewProps> = React.memo(({ totalReviews, sentimentBreakdown, platformBreakdown, questBreakdown }) => {
  const stats = [
    { label: 'Total reviews', value: totalReviews, color: 'text.primary', note: 'Across your connected stores' },
    { label: 'Positive', value: sentimentBreakdown.positive, color: 'success.main', note: 'What customers love' },
    { label: 'Negative', value: sentimentBreakdown.negative, color: 'error.main', note: 'Opportunities to improve' },
    { label: 'Neutral', value: sentimentBreakdown.neutral || 0, color: 'text.secondary', note: 'Feedback to explore' },
  ];
  const topics = questBreakdown && [
    ['Bug reports', questBreakdown.bug], ['Feature requests', questBreakdown.featureRequest], ['UI', questBreakdown.ui],
    ['Performance', questBreakdown.performance], ['Pricing', questBreakdown.pricing], ['Onboarding', questBreakdown.onboarding], ['Other', questBreakdown.other],
  ] as [string, number][];
  return <Box component="section" aria-label="Review overview" sx={{ mb: 3.5 }}>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, border: '1px solid', borderColor: 'divider', borderRadius: '14px', bgcolor: 'background.paper', overflow: 'hidden' }}>
      {stats.map((stat, index) => <Box key={stat.label} sx={{ p: { xs: 2, sm: 2.75 }, borderLeft: { xs: index % 2 ? '1px solid #e1e7e0' : 'none', md: index ? '1px solid #e1e7e0' : 'none' }, borderTop: { xs: index > 1 ? '1px solid #e1e7e0' : 'none', md: 'none' } }}>
        <Stack direction="row" alignItems="center" spacing={1}><Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: stat.color }} /><Typography variant="body2" color="text.secondary">{stat.label}</Typography></Stack>
        <Typography sx={{ fontSize: { xs: 28, sm: 34 }, fontWeight: 700, lineHeight: 1.3, letterSpacing: '-.04em', mt: 1, fontVariantNumeric: 'tabular-nums' }}>{stat.value.toLocaleString()}{index > 0 && <Typography component="span" sx={{ ml: 1, fontSize: 12, fontWeight: 400, color: 'text.secondary', letterSpacing: 0 }}>{totalReviews ? (stat.value / totalReviews * 100).toFixed(1) : '0.0'}%</Typography>}</Typography>
        <Typography sx={{ display: { xs: 'none', sm: 'block' }, fontSize: 12, color: 'text.secondary', mt: .5 }}>{stat.note}</Typography>
      </Box>)}
    </Box>
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1.5} sx={{ mt: 1.5 }}>
      <Typography variant="caption" color="text.secondary">Google Play <strong>{platformBreakdown.GooglePlay}</strong></Typography>
      <Typography variant="caption" color="text.secondary">App Store <strong>{platformBreakdown.AppleStore}</strong></Typography>
      <Typography variant="caption" color="text.secondary">Chrome Web Store <strong>{platformBreakdown.ChromeExt}</strong></Typography>
    </Stack>
    {topics && topics.some(([, count]) => count > 0) && <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} sx={{ mt: 2 }} aria-label="Review topics">
      {topics.filter(([, count]) => count > 0).map(([label, count]) => <Chip key={label} size="small" variant="outlined" label={`${label} · ${count}`} sx={{ bgcolor: 'background.paper', color: 'text.secondary', fontWeight: 400 }} />)}
    </Stack>}
  </Box>;
});
ReviewOverview.displayName = 'ReviewOverview';
export default ReviewOverview;
