"use client";

import React, { createContext, useContext } from 'react';
import { Subscription } from '@/lib/models/client/subscription';

const DashboardSubscriptionContext = createContext<Subscription | null>(null);

export function useSubscription() {
    return useContext(DashboardSubscriptionContext);
}

export default function SubscriptionProvider({
    subscription,
    children,
}: {
    subscription: Subscription | null;
    children: React.ReactNode;
}) {
    return (
        <DashboardSubscriptionContext.Provider value={subscription}>
            {children}
        </DashboardSubscriptionContext.Provider>
    );
}
