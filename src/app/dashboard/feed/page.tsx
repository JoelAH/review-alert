"use client";

import FeedTab from '@/components/dashboard/FeedTab';
import { useDashboardUser } from '@/components/dashboard/DashboardUserProvider';
import { useSearchParams } from 'next/navigation';

export default function FeedPage() {
    const user = useDashboardUser();
    const searchParams = useSearchParams();
    const highlightedReviewId = searchParams.get('reviewId');

    return (
        <FeedTab
            user={user}
            highlightedReviewId={highlightedReviewId}
        />
    );
}
