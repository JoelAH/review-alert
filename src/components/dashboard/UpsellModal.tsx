"use client";

import React, { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Typography,
  Box,
  Button,
} from '@mui/material';
import StarIcon from '@mui/icons-material/Star';
import { LoadingButton } from '@mui/lab';
import { toast } from 'react-toastify';
import { FREE_APP_LIMIT, PRO_APP_LIMIT } from '@/lib/utils/planUtils';

interface UpsellModalProps {
  open: boolean;
  onClose: () => void;
}

export default function UpsellModal({ open, onClose }: UpsellModalProps) {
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

  return (
    <Dialog
      open={open}
      onClose={!loading ? onClose : undefined}
      maxWidth="xs"
      fullWidth
    >
      {/* Blue gradient header matching SubscriptionSection */}
      <Box
        sx={{
          background: 'linear-gradient(135deg, #1565C0 0%, #1976D2 60%, #42A5F5 100%)',
          px: 3,
          py: 2.5,
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          position: 'relative',
          overflow: 'hidden',
          '&::before': {
            content: '""',
            position: 'absolute',
            top: -50,
            right: -50,
            width: 180,
            height: 180,
            borderRadius: '50%',
            background: 'rgba(255,255,255,0.07)',
            pointerEvents: 'none',
          },
        }}
      >
        <StarIcon sx={{ color: '#FFD700', fontSize: 32 }} />
        <Box>
          <Typography variant="h6" sx={{ fontWeight: 700, color: '#fff', lineHeight: 1.2 }}>
            Upgrade to Pro
          </Typography>
          <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.8)' }}>
            Unlock more app tracking
          </Typography>
        </Box>
      </Box>

      <DialogTitle sx={{ pt: 2.5, pb: 0, fontWeight: 700 }}>
        App limit reached
      </DialogTitle>

      <DialogContent sx={{ pt: 1.5 }}>
        <Typography variant="body1" color="text.secondary">
          The free plan supports {FREE_APP_LIMIT} tracked app. Upgrade to Pro to track up to {PRO_APP_LIMIT} apps.
        </Typography>
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1, flexDirection: 'column', alignItems: 'stretch' }}>
        <LoadingButton
          variant="contained"
          color="primary"
          size="large"
          loading={loading}
          disabled={loading}
          onClick={handleCheckout}
          startIcon={<StarIcon />}
          fullWidth
          sx={{
            py: 1.5,
            fontWeight: 700,
            fontSize: '1rem',
            boxShadow: 3,
            '&:hover': { boxShadow: 6 },
          }}
        >
          Upgrade to Pro
        </LoadingButton>
        <Button
          onClick={onClose}
          disabled={loading}
          variant="text"
          color="inherit"
          fullWidth
          sx={{ color: 'text.secondary' }}
        >
          Maybe later
        </Button>
      </DialogActions>
    </Dialog>
  );
}
