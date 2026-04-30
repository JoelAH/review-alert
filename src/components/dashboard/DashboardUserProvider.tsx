"use client";

import React, { createContext, useContext } from 'react';
import { User } from '@/lib/models/client/user';

const DashboardUserContext = createContext<User | null>(null);

export function useDashboardUser() {
    return useContext(DashboardUserContext);
}

export default function DashboardUserProvider({
    user,
    children,
}: {
    user: User | null;
    children: React.ReactNode;
}) {
    return (
        <DashboardUserContext.Provider value={user}>
            {children}
        </DashboardUserContext.Provider>
    );
}
