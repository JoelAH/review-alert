'use client';

import {
  XPAction,
  GamificationData
} from '@/types/gamification';
import {
  XP_VALUES,
  LEVEL_THRESHOLDS,
  LEVEL_TITLES,
  ACTION_DISPLAY_NAMES,
  calculateLevel,
  getXPForNextLevel,
  calculateStreakBonus,
  shouldAwardStreakBonus,
  calculateLevelProgress,
  getLevelTitle,
  formatXP,
  createDefaultGamificationData,
} from '@/lib/gamification/constants';

/**
 * Client-side XP Service - Pure calculation utilities without database operations.
 * Delegates to shared constants/functions in @/lib/gamification/constants.
 * This service can be safely imported by client components.
 */
export class XPClientService {
  static calculateLevel(xp: number): number {
    return calculateLevel(xp);
  }

  static getXPForNextLevel(currentXP: number): number {
    return getXPForNextLevel(currentXP);
  }

  static calculateStreakBonus(streakDays: number): number {
    return calculateStreakBonus(streakDays);
  }

  static getXPValue(action: XPAction): number {
    return XP_VALUES[action];
  }

  static getLevelThresholds(): number[] {
    return [...LEVEL_THRESHOLDS];
  }

  static getXPValues(): Record<XPAction, number> {
    return { ...XP_VALUES };
  }

  static shouldAwardStreakBonus(streakDays: number): boolean {
    return shouldAwardStreakBonus(streakDays);
  }

  static calculateLevelProgress(currentXP: number): number {
    return calculateLevelProgress(currentXP);
  }

  static getLevelTitle(level: number): string {
    return getLevelTitle(level);
  }

  static initializeGamificationData(): GamificationData {
    return createDefaultGamificationData();
  }

  /**
   * Simulate XP award calculation (client-side preview)
   */
  static simulateXPAward(
    currentXP: number,
    action: XPAction,
    metadata?: Record<string, any>
  ): {
    xpToAward: number;
    newTotalXP: number;
    currentLevel: number;
    newLevel: number;
    levelUp: boolean;
  } {
    let xpToAward = XP_VALUES[action];

    if (action === XPAction.LOGIN_STREAK_BONUS && metadata?.streakDays) {
      xpToAward = calculateStreakBonus(metadata.streakDays);
    }

    const currentLevel = calculateLevel(currentXP);
    const newTotalXP = currentXP + xpToAward;
    const newLevel = calculateLevel(newTotalXP);
    const levelUp = newLevel > currentLevel;

    return { xpToAward, newTotalXP, currentLevel, newLevel, levelUp };
  }

  static formatXP(xp: number): string {
    return formatXP(xp);
  }

  static getActionDisplayName(action: XPAction): string {
    return ACTION_DISPLAY_NAMES[action] || 'Unknown Action';
  }
}
