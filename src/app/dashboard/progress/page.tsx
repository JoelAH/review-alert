"use client";

import ProgressTab from '@/components/dashboard/ProgressTab';
import { useDashboardUser } from '@/components/dashboard/DashboardUserProvider';

export default function ProgressPage() {
    const user = useDashboardUser();

    return <ProgressTab user={user} />;
}
