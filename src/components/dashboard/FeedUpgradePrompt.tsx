"use client";

import React, { useState } from 'react';
import { Box, Paper, Typography } from '@mui/material';
import StarIcon from '@mui/icons-material/Star';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { LoadingButton } from '@mui/lab';
import { toast } from 'react-toastify';

interface FeedUpgradePromptProps {
  hiddenCount: number;
}

export default function FeedUpgradePrompt({ hiddenCount }: FeedUpgradePromptProps) {
  const [loading, setLoading] = useState(false);

  const handleCheckout = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/subscription/checkout', { method: 'POST' });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || 'Failed to start checkout. Please try again.');
        setLoading(false);
        return;
      }

      window.location.href = data.url;
    } catch {
      toast.error('Something went wrong. Please try again.');
      setLoading(false);
    }
  };

  const reviewLabel = hiddenCount === 1 ? 'review' : 'reviews';

  return (
    <Paper
      elevation={2}
      sx={{
        mt: 3,
        p: 3,
        background: 'linear-gradient(135deg, #E3F2FD 0%, #BBDEFB 100%)',
        border: '1px solid',
        borderColor: 'primary.light',
        borderRadius: 2,
        display: 'flex',
        flexDirection: { xs: 'column', sm: 'row' },
        alignItems: { xs: 'flex-start', sm: 'center' },
        gap: 2,
      }}
    >
      <LockOutlinedIcon sx={{ color: 'primary.main', fontSize: 32, flexShrink: 0 }} />

      <Box sx={{ flex: 1 }}>
        <Typography variant="body1" sx={{ fontWeight: 600, color: 'text.primary' }}>
          You have {hiddenCount} more {reviewLabel} — upgrade to Pro to see them all.
        </Typography>
      </Box>

      <LoadingButton
        variant="contained"
        color="primary"
        loading={loading}
        disabled={loading}
        onClick={handleCheckout}
        startIcon={<StarIcon />}
        sx={{
          flexShrink: 0,
          fontWeight: 700,
          px: 3,
          py: 1,
          boxShadow: 2,
          '&:hover': { boxShadow: 4 },
          whiteSpace: 'nowrap',
        }}
      >
        Upgrade to Pro
      </LoadingButton>
    </Paper>
  );
}
