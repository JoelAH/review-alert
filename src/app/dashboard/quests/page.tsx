"use client";

import QuestsTab from '@/components/dashboard/QuestsTab';
import { useDashboardUser } from '@/components/dashboard/DashboardUserProvider';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';

export default function QuestsPage() {
    const user = useDashboardUser();
    const router = useRouter();

    const handleViewReview = useCallback((reviewId: string) => {
        router.push(`/dashboard/feed?reviewId=${encodeURIComponent(reviewId)}`);
    }, [router]);

    return (
        <QuestsTab
            user={user}
            onViewReview={handleViewReview}
        />
    );
}
