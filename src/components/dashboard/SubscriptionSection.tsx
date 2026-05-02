"use client";

import React, { useState } from 'react';
import {
    Typography,
    Box,
    Paper,
    Chip,
    Button,
    Alert,
    Link,
} from '@mui/material';
import StarIcon from '@mui/icons-material/Star';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import CancelIcon from '@mui/icons-material/Cancel';
import { LoadingButton } from '@mui/lab';
import { toast } from 'react-toastify';
import { useSubscription } from '@/components/dashboard/SubscriptionProvider';

function formatDate(isoString?: string): string {
    if (!isoString) return 'N/A';
    return new Date(isoString).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });
}

export default function SubscriptionSection() {
    const subscription = useSubscription();
    const [loading, setLoading] = useState(false);

    const handleCheckout = async () => {
        setLoading(true);
        try {
            const res = await fetch('/api/subscription/checkout', { method: 'POST' });
            const data = await res.json();

            if (!res.ok) {
                toast.error(data.error || 'Failed to start checkout. Please try again.');
                return;
            }

            window.location.href = data.url;
        } catch {
            toast.error('Something went wrong. Please try again.');
        } finally {
            setLoading(false);
        }
    };

    // Active subscription
    if (subscription?.status === 'active') {
        return (
            <Paper elevation={1} sx={{ p: 3 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                    <StarIcon color="primary" />
                    <Typography variant="h6">Subscription</Typography>
                    <Chip label="Pro" color="primary" size="small" />
                </Box>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Member since {formatDate(subscription.subscribedAt)}
                </Typography>
                {subscription.renewsAt && (
                    <Typography variant="body2" color="text.secondary">
                        Next renewal: {formatDate(subscription.renewsAt)}
                    </Typography>
                )}
            </Paper>
        );
    }

    // Cancelled but not yet expired
    if (
        subscription?.status === 'cancelled' &&
        subscription.expiresAt &&
        new Date(subscription.expiresAt) > new Date()
    ) {
        return (
            <Paper elevation={1} sx={{ p: 3 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                    <CancelIcon color="warning" />
                    <Typography variant="h6">Subscription</Typography>
                    <Chip label="Cancelled" color="warning" size="small" />
                </Box>
                <Alert severity="warning" sx={{ mb: 0 }}>
                    Your Pro subscription has been cancelled. You&apos;ll retain access until{' '}
                    <strong>{formatDate(subscription.expiresAt)}</strong>.
                </Alert>
            </Paper>
        );
    }

    // Past due — payment issue
    if (subscription?.status === 'past_due') {
        return (
            <Paper elevation={1} sx={{ p: 3 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                    <WarningAmberIcon color="error" />
                    <Typography variant="h6">Subscription</Typography>
                    <Chip label="Past Due" color="error" size="small" />
                </Box>
                <Alert severity="error">
                    There&apos;s an issue with your payment. Please{' '}
                    <Link
                        href={(subscription as any).urls?.update_payment_method ?? '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        underline="always"
                    >
                        update your payment method
                    </Link>{' '}
                    to keep your Pro access.
                </Alert>
            </Paper>
        );
    }

    // No subscription / expired / any other status — show upgrade CTA
    return (
        <Paper elevation={1} sx={{ p: 3 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                <StarIcon color="action" />
                <Typography variant="h6">Upgrade to Pro</Typography>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                Get unlimited app tracking, priority notifications, and more for just{' '}
                <strong>$7&nbsp;/&nbsp;month</strong>.
            </Typography>
            <LoadingButton
                variant="contained"
                color="primary"
                loading={loading}
                disabled={loading}
                onClick={handleCheckout}
                startIcon={<StarIcon />}
            >
                Subscribe to Pro
            </LoadingButton>
        </Paper>
    );
}
