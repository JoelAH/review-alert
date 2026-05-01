/**
 * Gamification Constants & Pure Functions
 *
 * Single source of truth for XP values, level thresholds, streak bonuses,
 * and pure calculation functions shared by both server and client code.
 *
 * This file has NO database imports and NO "server-only" directive,
 * so it is safe to import from anywhere.
 */

import {
  XPAction,
  GamificationData,
} from '@/types/gamification';

// ---------------------------------------------------------------------------
// XP values awarded per action
// ---------------------------------------------------------------------------

export const XP_VALUES: Record<XPAction, number> = {
  [XPAction.QUEST_CREATED]: 10,
  [XPAction.QUEST_IN_PROGRESS]: 5,
  [XPAction.QUEST_COMPLETED]: 15,
  [XPAction.APP_ADDED]: 20,
  [XPAction.REVIEW_INTERACTION]: 8,
  [XPAction.LOGIN_STREAK_BONUS]: 0, // Variable — use calculateStreakBonus()
};

// ---------------------------------------------------------------------------
// Level thresholds — XP required to reach each level (index 0 = Level 1)
// ---------------------------------------------------------------------------

export const LEVEL_THRESHOLDS: number[] = [
  0,      // Level 1
  100,    // Level 2
  250,    // Level 3
  500,    // Level 4
  1000,   // Level 5
  1750,   // Level 6
  2750,   // Level 7
  4000,   // Level 8
  5500,   // Level 9
  7500,   // Level 10
  10000,  // Level 11
];

// ---------------------------------------------------------------------------
// Level titles
// ---------------------------------------------------------------------------

export const LEVEL_TITLES: string[] = [
  'Novice',      // Level 1
  'Apprentice',  // Level 2
  'Explorer',    // Level 3
  'Adventurer',  // Level 4
  'Specialist',  // Level 5
  'Expert',      // Level 6
  'Master',      // Level 7
  'Champion',    // Level 8
  'Legend',       // Level 9
  'Grandmaster', // Level 10
  'Mythic',      // Level 11+
];

// ---------------------------------------------------------------------------
// Action display names
// ---------------------------------------------------------------------------

export const ACTION_DISPLAY_NAMES: Record<XPAction, string> = {
  [XPAction.QUEST_CREATED]: 'Quest Created',
  [XPAction.QUEST_IN_PROGRESS]: 'Quest Started',
  [XPAction.QUEST_COMPLETED]: 'Quest Completed',
  [XPAction.APP_ADDED]: 'App Added',
  [XPAction.REVIEW_INTERACTION]: 'Review Interaction',
  [XPAction.LOGIN_STREAK_BONUS]: 'Login Streak Bonus',
};

// ---------------------------------------------------------------------------
// Pure calculation functions
// ---------------------------------------------------------------------------

/** Calculate user level based on total XP. */
export function calculateLevel(xp: number): number {
  if (xp < 0) return 1;
  for (let i = LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
    if (xp >= LEVEL_THRESHOLDS[i]) {
      return i + 1;
    }
  }
  return 1;
}

/** XP remaining until the next level, or 0 if at max. */
export function getXPForNextLevel(currentXP: number): number {
  const currentLevel = calculateLevel(currentXP);
  const nextLevelIndex = currentLevel; // levels are 1-indexed
  if (nextLevelIndex >= LEVEL_THRESHOLDS.length) return 0;
  return LEVEL_THRESHOLDS[nextLevelIndex] - currentXP;
}

/** Streak bonus XP based on consecutive login days. */
export function calculateStreakBonus(streakDays: number): number {
  if (streakDays >= 14) return 15;
  if (streakDays >= 7) return 10;
  if (streakDays >= 3) return 5;
  return 0;
}

/** Whether a streak bonus should fire at this exact day count. */
export function shouldAwardStreakBonus(streakDays: number): boolean {
  return streakDays === 3 || streakDays === 7 || streakDays === 14;
}

/** Progress to next level as a percentage (0–100). */
export function calculateLevelProgress(currentXP: number): number {
  const currentLevel = calculateLevel(currentXP);
  const currentLevelThreshold = LEVEL_THRESHOLDS[currentLevel - 1] || 0;
  const nextLevelThreshold = LEVEL_THRESHOLDS[currentLevel] || currentXP;
  if (nextLevelThreshold === currentXP) return 100;
  const progressInLevel = currentXP - currentLevelThreshold;
  const totalLevelXP = nextLevelThreshold - currentLevelThreshold;
  return Math.round((progressInLevel / totalLevelXP) * 100);
}

/** Human-readable level title. */
export function getLevelTitle(level: number): string {
  return LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)] || 'Mythic';
}

/** Format XP for display (e.g. "1.5K XP"). */
export function formatXP(xp: number): string {
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(1)}M XP`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(1)}K XP`;
  return `${xp} XP`;
}

/** Default gamification data for new users. */
export function createDefaultGamificationData(): GamificationData {
  return {
    xp: 0,
    level: 1,
    badges: [],
    streaks: {
      currentLoginStreak: 0,
      longestLoginStreak: 0,
    },
    activityCounts: {
      questsCreated: 0,
      questsCompleted: 0,
      questsInProgress: 0,
      appsAdded: 0,
      reviewInteractions: 0,
    },
    xpHistory: [],
  };
}

/** Update activity counts in-place based on the action performed. */
export function updateActivityCounts(gamificationData: GamificationData, action: XPAction): void {
  switch (action) {
    case XPAction.QUEST_CREATED:
      gamificationData.activityCounts.questsCreated++;
      break;
    case XPAction.QUEST_IN_PROGRESS:
      gamificationData.activityCounts.questsInProgress++;
      break;
    case XPAction.QUEST_COMPLETED:
      gamificationData.activityCounts.questsCompleted++;
      break;
    case XPAction.APP_ADDED:
      gamificationData.activityCounts.appsAdded++;
      break;
    case XPAction.REVIEW_INTERACTION:
      gamificationData.activityCounts.reviewInteractions++;
      break;
    // LOGIN_STREAK_BONUS doesn't update activity counts
  }
}
