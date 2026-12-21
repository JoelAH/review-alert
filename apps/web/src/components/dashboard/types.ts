import { Review } from '@/lib/models/client/review';
import { Quest, QuestState } from '@/lib/models/client/quest';

export interface ReviewCardProps {
  review: Review;
  appName: string;
  platform: 'GooglePlay' | 'AppleStore' | 'ChromeExt';
  onQuestCreated?: (questId: string) => void;
  onDelete?: (reviewId: string) => void;
  highlighted?: boolean;
  actionsDisabled?: boolean;
}

export interface QuestCardProps {
  quest: Quest;
  onStateChange: (questId: string, newState: QuestState) => void;
  onEdit: (quest: Quest) => void;
}

export interface ReviewOverviewProps {
  totalReviews: number;
  sentimentBreakdown: {
    positive: number;
    negative: number;
    neutral: number;
  };
  platformBreakdown: {
    GooglePlay: number;
    AppleStore: number;
    ChromeExt: number;
  };
  questBreakdown?: {
    bug: number;
    featureRequest: number;
    ui: number;
    performance: number;
    pricing: number;
    onboarding: number;
    other: number;
  };
}

export interface AppOption {
  _id: string;
  appName: string;
  store: 'ChromeExt' | 'GooglePlay' | 'AppleStore';
}

export interface ReviewFiltersProps {
  filters: {
    platform?: 'GooglePlay' | 'AppleStore' | 'ChromeExt';
    rating?: number;
    sentiment?: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
    quest?: 'BUG' | 'FEATURE_REQUEST' | 'UI' | 'PERFORMANCE' | 'PRICING' | 'ONBOARDING' | 'OTHER';
    search?: string;
    appId?: string;
  };
  apps?: AppOption[];
  onFiltersChange: (filters: ReviewFiltersProps['filters']) => void;
}

export type Platform = 'GooglePlay' | 'AppleStore' | 'ChromeExt';