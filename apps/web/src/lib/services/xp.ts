/**
 * XP Service - Server-side XP operations with database access
 * Handles XP awarding, database updates, and server-side gamification logic
 *
 * WARNING: This service imports server-only code and should NOT be imported by client components.
 * Use XPClientService for client-side XP calculations and utilities.
 */

import UserModel from '@/lib/models/server/user';
import { GamificationPersistenceService } from './gamificationPersistence';
import {
  XPAction,
  XPAwardResult,
  GamificationData
} from '@/types/gamification';
import {
  XP_VALUES,
  LEVEL_THRESHOLDS,
  calculateLevel,
  getXPForNextLevel,
  calculateStreakBonus,
  shouldAwardStreakBonus,
  createDefaultGamificationData,
} from '@/lib/gamification/constants';

export class XPService {
  /**
   * Award XP to a user for a specific action (with atomic operations and error recovery)
   */
  static async awardXP(
    userId: string,
    action: XPAction,
    metadata?: Record<string, any>
  ): Promise<XPAwardResult> {
    return GamificationPersistenceService.awardXPAtomic(userId, action, metadata);
  }

  /** Calculate user level based on total XP. */
  static calculateLevel(xp: number): number {
    return calculateLevel(xp);
  }

  /** Get XP required for next level. */
  static getXPForNextLevel(currentXP: number): number {
    return getXPForNextLevel(currentXP);
  }

  /** Calculate streak bonus XP based on consecutive days. */
  static calculateStreakBonus(streakDays: number): number {
    return calculateStreakBonus(streakDays);
  }

  /**
   * Get user's complete gamification data (with error recovery)
   */
  static async getUserGamificationData(userId: string): Promise<GamificationData | null> {
    try {
      return await GamificationPersistenceService.getUserGamificationDataSafe(userId);
    } catch (error) {
      console.error('Error fetching gamification data:', error);
      return null;
    }
  }

  /** Get level thresholds for reference. */
  static getLevelThresholds(): number[] {
    return [...LEVEL_THRESHOLDS];
  }

  /** Get XP values for different actions. */
  static getXPValues(): Record<XPAction, number> {
    return { ...XP_VALUES };
  }

  /**
   * Update user login streak and award streak bonus XP if applicable
   */
  static async updateLoginStreak(userId: string): Promise<XPAwardResult | null> {
    try {
      const currentGamificationData = await GamificationPersistenceService.getUserGamificationDataSafe(userId);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const lastLoginDate = currentGamificationData.streaks.lastLoginDate;
      let newStreakData = { ...currentGamificationData.streaks };

      if (!lastLoginDate) {
        newStreakData = {
          currentLoginStreak: 1,
          longestLoginStreak: Math.max(1, currentGamificationData.streaks.longestLoginStreak),
          lastLoginDate: today,
        };
      } else {
        const lastLogin = new Date(lastLoginDate);
        lastLogin.setHours(0, 0, 0, 0);
        const daysDifference = Math.floor((today.getTime() - lastLogin.getTime()) / (1000 * 60 * 60 * 24));

        if (daysDifference === 0) {
          return null;
        } else if (daysDifference === 1) {
          const newCurrentStreak = currentGamificationData.streaks.currentLoginStreak + 1;
          newStreakData = {
            currentLoginStreak: newCurrentStreak,
            longestLoginStreak: Math.max(newCurrentStreak, currentGamificationData.streaks.longestLoginStreak),
            lastLoginDate: today,
          };
        } else {
          newStreakData = {
            currentLoginStreak: 1,
            longestLoginStreak: currentGamificationData.streaks.longestLoginStreak,
            lastLoginDate: today,
          };
        }
      }

      const updatedGamificationData: GamificationData = {
        ...currentGamificationData,
        streaks: newStreakData,
      };

      GamificationPersistenceService.validateGamificationData(updatedGamificationData);

      await UserModel.findOneAndUpdate({ uid: userId }, {
        gamification: updatedGamificationData,
        updatedAt: new Date()
      }, { runValidators: true });

      const streakBonus = calculateStreakBonus(newStreakData.currentLoginStreak);
      if (streakBonus > 0) {
        return await this.awardXP(userId, XPAction.LOGIN_STREAK_BONUS, {
          streakDays: newStreakData.currentLoginStreak,
        });
      }

      return null;
    } catch (error) {
      console.error('Error updating login streak:', error);
      throw new Error(`Failed to update login streak: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /** Check if user should receive streak bonus for current streak length. */
  static shouldAwardStreakBonus(streakDays: number): boolean {
    return shouldAwardStreakBonus(streakDays);
  }
}
