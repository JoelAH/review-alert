import type { Metadata } from 'next';
import DashboardShell from "@/components/dashboard/DashboardShell";
import DashboardUserProvider from "@/components/dashboard/DashboardUserProvider";
import SubscriptionProvider from "@/components/dashboard/SubscriptionProvider";
import dbConnect from "@/lib/db/db";
import { getSubscriptionByUid } from "@/lib/db/subscription";
import { getUser } from "@/lib/db/user";
import { formatSubscription } from "@/lib/models/server/subscription";
import { formatUser } from "@/lib/models/server/user";
import { checkAuth } from "@/lib/services/middleware";
import { semanticSearchEnabled } from '@/lib/search/access';
import { documentsUIEnabled } from '@/lib/documents/access';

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
        <DashboardUserProvider user={user}>
            <SubscriptionProvider subscription={subscription}>
                <DashboardShell user={user} mcpEnabled={process.env.MCP_ENABLED === 'true'}
                    semanticSearchEnabled={semanticSearchEnabled(userClaims?.uid || '')}
                    documentsEnabled={documentsUIEnabled(userClaims?.uid || '')}
                    assistantEnabled={process.env.AI_ASSISTANT_ENABLED === 'true' && (process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).includes(userClaims?.uid || '')}>
                    {children}
                </DashboardShell>
            </SubscriptionProvider>
        </DashboardUserProvider>
    );
}
