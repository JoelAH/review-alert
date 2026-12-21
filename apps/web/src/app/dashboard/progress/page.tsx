"use client";

import dynamic from 'next/dynamic';
import { useDashboardUser } from '@/components/dashboard/DashboardUserProvider';
import { Box, Skeleton, Card, CardContent, Grid } from '@mui/material';

const ProgressTab = dynamic(
    () => import('@/components/dashboard/ProgressTab'),
    {
        ssr: false,
        loading: () => (
            <Box>
                <Box sx={{ mb: 3 }}>
                    <Skeleton variant="text" width={200} height={32} sx={{ mb: 1 }} />
                    <Skeleton variant="text" width={350} height={20} />
                </Box>
                <Card>
                    <CardContent>
                        <Grid container spacing={3}>
                            <Grid item xs={12} md={6}>
                                <Skeleton variant="rectangular" height={200} sx={{ borderRadius: 1 }} />
                            </Grid>
                            <Grid item xs={12} md={6}>
                                <Skeleton variant="rectangular" height={200} sx={{ borderRadius: 1 }} />
                            </Grid>
                        </Grid>
                    </CardContent>
                </Card>
            </Box>
        ),
    }
);

export default function ProgressPage() {
    const user = useDashboardUser();

    return <ProgressTab user={user} />;
}
