"use client";

import React, { useEffect, useCallback, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
    Box,
    Tabs,
    Tab,
    useTheme,
    useMediaQuery,
    Badge,
} from '@mui/material';
import { User } from '@/lib/models/client/user';
import { QuestState } from '@/lib/models/client/quest';
import { QuestService } from '@/lib/services/quests';

const TAB_ROUTES = [
    { label: 'Feed', path: '/dashboard/feed' },
    { label: 'Quests', path: '/dashboard/quests' },
    { label: 'Progress', path: '/dashboard/progress' },
    { label: 'Command Center', path: '/dashboard/command-center' },
    { label: 'Search reviews', path: '/dashboard/search' },
    { label: 'Documents', path: '/dashboard/documents' },
    { label: 'Ask reviews', path: '/dashboard/assistant' },
] as const;

function getTabIndex(pathname: string): number {
    const index = TAB_ROUTES.findIndex((tab) => pathname.startsWith(tab.path));
    return index === -1 ? 0 : index;
}

export default function DashboardTabs({ user, semanticSearchEnabled = false, documentsEnabled = false, assistantEnabled = false }: { user: User | null; semanticSearchEnabled?: boolean; documentsEnabled?: boolean; assistantEnabled?: boolean }) {
    const pathname = usePathname();
    const router = useRouter();
    const theme = useTheme();
    const isMobile = useMediaQuery(theme.breakpoints.down('md'));

    const index = getTabIndex(pathname);
    const currentTab = (index === 4 && !semanticSearchEnabled) || (index === 5 && !documentsEnabled) || (index === 6 && !assistantEnabled) ? 0 : index;

    const [questCounts, setQuestCounts] = useState({
        open: 0,
        inProgress: 0,
        total: 0,
    });

    const loadQuestCounts = useCallback(async () => {
        if (!user) {
            setQuestCounts({ open: 0, inProgress: 0, total: 0 });
            return;
        }

        try {
            const response = await QuestService.fetchQuests();
            const quests = response.quests;

            setQuestCounts({
                open: quests.filter((q) => q.state === QuestState.OPEN).length,
                inProgress: quests.filter((q) => q.state === QuestState.IN_PROGRESS).length,
                total: quests.length,
            });
        } catch (error) {
            console.error('Failed to load quest counts:', error);
        }
    }, [user]);

    useEffect(() => {
        loadQuestCounts();
    }, [loadQuestCounts]);

    const handleChange = (_event: React.SyntheticEvent, newValue: number) => {
        router.push(TAB_ROUTES[newValue].path);
    };

    return (
        <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
            <Tabs
                value={currentTab}
                onChange={handleChange}
                aria-label="dashboard tabs"
                variant={isMobile ? (semanticSearchEnabled || documentsEnabled || assistantEnabled ? 'scrollable' : 'fullWidth') : 'standard'}
                sx={{
                    '& .MuiTab-root': {
                        textTransform: 'none',
                        fontWeight: 500,
                        fontSize: isMobile ? '0.875rem' : '1rem',
                        minHeight: isMobile ? 48 : 56,
                    },
                }}
            >
                <Tab value={0} label="Feed" id="dashboard-tab-0" aria-controls="dashboard-tabpanel-0" />
                <Tab
                    value={1}
                    label={
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <span>Quests</span>
                            {questCounts.total > 0 && (
                                <Badge
                                    badgeContent={questCounts.open + questCounts.inProgress}
                                    color="primary"
                                    max={99}
                                    sx={{
                                        '& .MuiBadge-badge': {
                                            fontSize: '0.75rem',
                                            minWidth: '18px',
                                            height: '18px',
                                            padding: '0 4px',
                                        },
                                    }}
                                >
                                    <Box sx={{ width: 8 }} />
                                </Badge>
                            )}
                        </Box>
                    }
                    id="dashboard-tab-1"
                    aria-controls="dashboard-tabpanel-1"
                />
                <Tab value={2} label="Progress" id="dashboard-tab-2" aria-controls="dashboard-tabpanel-2" />
                <Tab value={3} label="Command Center" id="dashboard-tab-3" aria-controls="dashboard-tabpanel-3" />
                {semanticSearchEnabled && <Tab value={4} label="Search reviews" id="dashboard-tab-4" aria-controls="dashboard-tabpanel-4" />}
                {documentsEnabled && <Tab value={5} label="Documents" id="dashboard-tab-5" aria-controls="dashboard-tabpanel-5" />}
                {assistantEnabled && <Tab value={6} label="Ask reviews" id="dashboard-tab-6" aria-controls="dashboard-tabpanel-6" />}
            </Tabs>
        </Box>
    );
}
