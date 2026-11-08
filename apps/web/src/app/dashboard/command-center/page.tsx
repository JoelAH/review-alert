"use client";

import CommandCenterTab from '@/components/dashboard/CommandCenterTab';
import { useDashboardUser } from '@/components/dashboard/DashboardUserProvider';

export default function CommandCenterPage() {
    const user = useDashboardUser();

    return <CommandCenterTab user={user} />;
}
