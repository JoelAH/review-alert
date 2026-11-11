import type { Metadata } from 'next';
import DashboardNavigation from "@/components/DashboardNavigation";
import DashboardTabs from "@/components/dashboard/DashboardTabs";
import DashboardUserProvider from "@/components/dashboard/DashboardUserProvider";
import SubscriptionProvider from "@/components/dashboard/SubscriptionProvider";
import dbConnect from "@/lib/db/db";
import { getSubscriptionByUid } from "@/lib/db/subscription";
import { getUser } from "@/lib/db/user";
import { formatSubscription } from "@/lib/models/server/subscription";
import { formatUser } from "@/lib/models/server/user";
import { checkAuth } from "@/lib/services/middleware";
import { semanticSearchEnabled } from '@/lib/search/access';
import { Container, Box, Typography } from "@mui/material";

export const metadata: Metadata = { title: 'Dashboard', robots: { index: false, follow: false } };

export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const userClaims = await checkAuth();
    await dbConnect();

    let user = null;
    const res = await getUser(userClaims?.uid || '');
    if (res) {
        user = formatUser(res);
    }

    let subscription = null;
    const subscriptionDoc = await getSubscriptionByUid(userClaims?.uid || '');
    if (subscriptionDoc) {
        subscription = formatSubscription(subscriptionDoc);
    }

    return (
        <>
            <DashboardNavigation />
            <Container maxWidth="lg" sx={{ py: 2 }}>
                <Box sx={{ mb: 3 }}>
                    <Typography
                        variant="h4"
                        component="h1"
                        gutterBottom
                        sx={{ fontWeight: 600 }}
                    >
                        Dashboard
                    </Typography>
                    <Typography
                        variant="body1"
                        color="text.secondary"
                        sx={{ mb: 2 }}
                    >
                        Monitor your app reviews and stay on top of user feedback
                    </Typography>
                </Box>

                <DashboardTabs user={user} semanticSearchEnabled={semanticSearchEnabled(userClaims?.uid || '')} />

                <DashboardUserProvider user={user}>
                    <SubscriptionProvider subscription={subscription}>
                        <Box sx={{ py: 3 }}>
                            {children}
                        </Box>
                    </SubscriptionProvider>
                </DashboardUserProvider>
            </Container>
        </>
    );
}
