"use client";

import React, { useState } from 'react';
import {
    Typography,
    Box,
    Paper,
    Chip,
    Alert,
    Link,
    List,
    ListItem,
    ListItemIcon,
    ListItemText,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogContentText,
    DialogActions,
    Button,
} from '@mui/material';
import StarIcon from '@mui/icons-material/Star';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import CancelIcon from '@mui/icons-material/Cancel';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import SpeedIcon from '@mui/icons-material/Speed';
import AppsIcon from '@mui/icons-material/Apps';
import { LoadingButton } from '@mui/lab';
import { toast } from 'react-toastify';
import { useRouter } from 'next/navigation';
import { useSubscription } from '@/components/dashboard/SubscriptionProvider';

function formatDate(isoString?: string): string {
    if (!isoString) return 'N/A';
    return new Date(isoString).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });
}

const PRO_FEATURES = [
    { icon: <AppsIcon fontSize="small" />, text: 'Unlimited app tracking across all stores' },
    { icon: <NotificationsActiveIcon fontSize="small" />, text: 'Unlimited reviews and analysis' },
    { icon: <SpeedIcon fontSize="small" />, text: 'Unlimited Quests' },
];

export default function SubscriptionSection() {
    const subscription = useSubscription();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
    const [cancelling, setCancelling] = useState(false);

    const handleCheckout = async () => {
        setLoading(true);
        try {
            const res = await fetch('/api/subscription/checkout', { method: 'POST' });
            const data = await res.json();

            if (!res.ok) {
                toast.error(data.error || 'Failed to start checkout. Please try again.');
                return;
            }
            console.log(data.url)
            window.location.href = data.url;
        } catch {
            toast.error('Something went wrong. Please try again.');
            setLoading(false);
        }
    };

    const handleCancelConfirm = async () => {
        setCancelling(true);
        try {
            const res = await fetch('/api/subscription/cancel', { method: 'DELETE' });
            const data = await res.json();

            if (!res.ok) {
                toast.error(data.error || 'Failed to cancel subscription. Please try again.');
                return;
            }

            toast.success('Your subscription has been cancelled. You\'ll retain access until the end of the billing period.');
            setCancelDialogOpen(false);
            router.refresh();
        } catch {
            toast.error('Something went wrong. Please try again.');
        } finally {
            setCancelling(false);
        }
    };

    // A manual grant provides Pro features without inventing a billing subscription.
    if (subscription?.proOverride === true && subscription.status !== 'active') {
        return (
            <Paper elevation={1} sx={{ p: 3, borderLeft: 4, borderColor: 'success.main', borderRadius: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                    <StarIcon color="primary" />
                    <Typography variant="h6" sx={{ fontWeight: 700 }}>Pro access</Typography>
                    <Chip label="Granted" color="success" size="small" />
                </Box>
                <Alert severity="success">Pro access has been granted to your account. All Pro features are available.</Alert>
            </Paper>
        );
    }

    // Active subscription
    if (subscription?.status === 'active') {
        return (
            <Paper
                elevation={0}
                sx={{
                    p: 3,
                    background: 'linear-gradient(135deg, #1565C0 0%, #1976D2 60%, #42A5F5 100%)',
                    color: '#fff',
                    borderRadius: 2,
                    position: 'relative',
                    overflow: 'hidden',
                    '&::before': {
                        content: '""',
                        position: 'absolute',
                        top: -40,
                        right: -40,
                        width: 160,
                        height: 160,
                        borderRadius: '50%',
                        background: 'rgba(255,255,255,0.08)',
                        pointerEvents: 'none',
                    },
                }}
            >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
                    <StarIcon sx={{ color: '#FFD700', fontSize: 28 }} />
                    <Typography variant="h6" sx={{ fontWeight: 700, color: '#fff' }}>
                        Pro Subscription
                    </Typography>
                    <Chip
                        label="Active"
                        size="small"
                        sx={{
                            backgroundColor: 'rgba(255,255,255,0.2)',
                            color: '#fff',
                            fontWeight: 600,
                            border: '1px solid rgba(255,255,255,0.4)',
                        }}
                    />
                </Box>
                {subscription.proOverride === true && (
                    <Alert severity="info" sx={{ mb: 2 }}>
                        Your account also has granted Pro access. Cancelling billing will not remove this access while the grant remains enabled.
                    </Alert>
                )}
                <Typography variant="body2" sx={{ color: 'rgba(255,255,255,0.85)', mb: 0.5 }}>
                    Member since {formatDate(subscription.subscribedAt)}
                </Typography>
                {subscription.renewsAt && (
                    <Typography variant="body2" sx={{ color: 'rgba(255,255,255,0.75)' }}>
                        Next renewal: {formatDate(subscription.renewsAt)}
                    </Typography>
                )}
                <Box sx={{ mt: 2 }}>
                    <Link
                        component="button"
                        variant="caption"
                        onClick={() => setCancelDialogOpen(true)}
                        sx={{
                            color: 'rgba(255,255,255,0.6)',
                            textDecorationColor: 'rgba(255,255,255,0.4)',
                            cursor: 'pointer',
                            '&:hover': { color: 'rgba(255,255,255,0.9)' },
                        }}
                    >
                        Cancel subscription
                    </Link>
                </Box>

                {/* Cancel confirmation modal */}
                <Dialog
                    open={cancelDialogOpen}
                    onClose={() => !cancelling && setCancelDialogOpen(false)}
                    maxWidth="xs"
                    fullWidth
                >
                    <DialogTitle sx={{ fontWeight: 700 }}>Cancel subscription?</DialogTitle>
                    <DialogContent>
                        <DialogContentText>
                            You&apos;ll keep Pro access until the end of your current billing period
                            {subscription.renewsAt && (
                                <> ({formatDate(subscription.renewsAt)})</>
                            )}
                            . {subscription.proOverride === true
                                ? 'Your granted Pro access will remain available while the grant is enabled.'
                                : 'After that, your account will revert to the free plan.'}
                        </DialogContentText>
                    </DialogContent>
                    <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
                        <Button
                            onClick={() => setCancelDialogOpen(false)}
                            disabled={cancelling}
                            variant="outlined"
                        >
                            Keep subscription
                        </Button>
                        <LoadingButton
                            onClick={handleCancelConfirm}
                            loading={cancelling}
                            color="error"
                            variant="contained"
                        >
                            Yes, cancel
                        </LoadingButton>
                    </DialogActions>
                </Dialog>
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
            <Paper elevation={1} sx={{ p: 3, borderLeft: 4, borderColor: 'warning.main', borderRadius: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                    <CancelIcon color="warning" />
                    <Typography variant="h6" sx={{ fontWeight: 700 }}>Subscription</Typography>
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
            <Paper elevation={1} sx={{ p: 3, borderLeft: 4, borderColor: 'error.main', borderRadius: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                    <WarningAmberIcon color="error" />
                    <Typography variant="h6" sx={{ fontWeight: 700 }}>Subscription</Typography>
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

    // No subscription / expired / any other status — prominent upgrade CTA
    return (
        <Paper
            elevation={0}
            sx={{
                borderRadius: 2,
                overflow: 'hidden',
                border: '1px solid',
                borderColor: 'primary.light',
            }}
        >
            {/* Header banner */}
            <Box
                sx={{
                    background: 'linear-gradient(135deg, #1565C0 0%, #1976D2 60%, #42A5F5 100%)',
                    px: 3,
                    py: 2.5,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 2,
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
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <StarIcon sx={{ color: '#FFD700', fontSize: 32 }} />
                    <Box>
                        <Typography variant="h6" sx={{ fontWeight: 700, color: '#fff', lineHeight: 1.2 }}>
                            Upgrade to Pro
                        </Typography>
                        <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.8)' }}>
                            Unlock the full ReviewQuest experience
                        </Typography>
                    </Box>
                </Box>
                <Box sx={{ textAlign: { xs: 'left', sm: 'right' } }}>
                    <Typography variant="h4" sx={{ fontWeight: 800, color: '#fff', lineHeight: 1 }}>
                        $7
                    </Typography>
                    <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.8)' }}>
                        per month
                    </Typography>
                </Box>
            </Box>

            {/* Features + CTA */}
            <Box sx={{ px: 3, py: 2.5, backgroundColor: 'background.paper' }}>
                <List dense disablePadding sx={{ mb: 2.5 }}>
                    {PRO_FEATURES.map((feature, i) => (
                        <ListItem key={i} disableGutters sx={{ py: 0.5 }}>
                            <ListItemIcon sx={{ minWidth: 32, color: 'primary.main' }}>
                                <CheckCircleIcon fontSize="small" color="primary" />
                            </ListItemIcon>
                            <ListItemText
                                primary={feature.text}
                                primaryTypographyProps={{ variant: 'body2', fontWeight: 500 }}
                            />
                        </ListItem>
                    ))}
                </List>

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
                    Subscribe to Pro — $7 / month
                </LoadingButton>

                <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', textAlign: 'center', mt: 1.5 }}
                >
                    Cancel anytime · Secure checkout via Lemon Squeezy
                </Typography>
            </Box>
        </Paper>
    );
}
