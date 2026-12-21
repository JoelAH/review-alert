# Gamification System Documentation

## Overview

ReviewQuest's gamification system rewards users with XP, levels, badges, and streaks for engaging with the platform — creating quests, adding apps, interacting with reviews, and maintaining login streaks.

---

## Core Concepts

### XP (Experience Points)

Users earn XP for specific actions. XP accumulates and drives level progression.

| Action | XP Awarded |
|---|---|
| `APP_ADDED` | 20 |
| `QUEST_COMPLETED` | 15 |
| `QUEST_CREATED` | 10 |
| `REVIEW_INTERACTION` | 8 |
| `QUEST_IN_PROGRESS` | 5 |
| `LOGIN_STREAK_BONUS` | Variable (see Streaks) |

Defined in: `src/types/gamification.ts` (`XPAction` enum)
XP values in: `src/lib/services/xp.ts` and `src/lib/services/xpClient.ts` (duplicated)

### Levels

Levels are calculated from cumulative XP using fixed thresholds:

| Level | Title | XP Required |
|---|---|---|
| 1 | Novice | 0 |
| 2 | Apprentice | 100 |
| 3 | Explorer | 250 |
| 4 | Adventurer | 500 |
| 5 | Specialist | 1,000 |
| 6 | Expert | 1,750 |
| 7 | Master | 2,750 |
| 8 | Champion | 4,000 |
| 9 | Legend | 5,500 |
| 10 | Grandmaster | 7,500 |
| 11 | Mythic | 10,000 |

Level titles defined in: `src/lib/services/xpClient.ts` (`getLevelTitle()`)
Level thresholds defined in: `src/lib/services/xp.ts` and `src/lib/services/xpClient.ts` (duplicated)

### Streaks

Login streaks track consecutive days a user logs in. Bonus XP is awarded at milestones:

| Streak Length | Bonus XP |
|---|---|
| 3 days | 5 XP |
| 7 days | 10 XP |
| 14 days | 15 XP |

Tracked fields: `currentLoginStreak`, `longestLoginStreak`, `lastLoginDate`
Logic in: `src/lib/services/xp.ts` (`updateLoginStreak()`, `calculateStreakBonus()`)

### Badges

8 predefined badges across 4 categories:

**Milestone badges** (XP thresholds):
- Getting Started — 100 XP
- Quest Explorer — 500 XP
- Review Master — 1,000 XP
- Platform Expert — 2,500 XP

**Achievement badges** (activity counts):
- Quest Warrior — 10 quests completed
- Quest Legend — 50 quests completed

**Streak badges**:
- Dedicated User — 7-day login streak

**Collection badges**:
- App Collector — 3 apps added

Defined in: `src/lib/services/badges.ts` (`BADGE_DEFINITIONS`)
Types in: `src/types/gamification.ts` (`BadgeCategory`, `BadgeDefinition`, `BadgeRequirement`)

---

## Architecture

### Data Model

All gamification state lives on the User document in MongoDB as an embedded `gamification` field:

```typescript
// src/types/gamification.ts
interface GamificationData {
  xp: number;
  level: number;
  badges: Badge[];
  streaks: {
    currentLoginStreak: number;
    longestLoginStreak: number;
    lastLoginDate?: Date;
  };
  activityCounts: {
    questsCreated: number;
    questsCompleted: number;
    questsInProgress: number;
    appsAdded: number;
    reviewInteractions: number;
  };
  xpHistory: XPTransaction[];
}
```

Schema: `src/lib/models/server/user.ts` (embedded under `gamification`)

### Service Layer

```
┌─────────────────────────────────────────────────────────────────┐
│                     SHARED (server + client)                    │
│                                                                 │
│  constants.ts (src/lib/gamification/constants.ts)               │
│    ├── XP_VALUES, LEVEL_THRESHOLDS, LEVEL_TITLES                │
│    ├── calculateLevel(), getXPForNextLevel()                    │
│    ├── calculateStreakBonus(), calculateLevelProgress()          │
│    ├── formatXP(), getLevelTitle(), shouldAwardStreakBonus()     │
│    ├── createDefaultGamificationData()                          │
│    └── updateActivityCounts()                                   │
│                                                                 │
├─────────────────────────────────────────────────────────────────┤
│                        SERVER SIDE                              │
│                                                                 │
│  XPService (xp.ts)                                              │
│    ├── awardXP() ──→ delegates to GamificationPersistenceService│
│    ├── getUserGamificationData()                                │
│    └── updateLoginStreak()                                      │
│                                                                 │
│  GamificationPersistenceService (gamificationPersistence.ts)    │
│    ├── awardXPAtomic() ── atomic DB write with rollback         │
│    ├── validateGamificationData()                               │
│    ├── createBackup() / recoverFromBackup()                     │
│    └── resolveDataConflicts()                                   │
│                                                                 │
│  BadgeService (badges.ts)                                       │
│    ├── checkAndAwardBadges() ── called after every XP award     │
│    ├── getBadgeProgress()                                       │
│    └── BADGE_DEFINITIONS (constant)                             │
│                                                                 │
├─────────────────────────────────────────────────────────────────┤
│                        CLIENT SIDE                              │
│                                                                 │
│  XPClientService (xpClient.ts)                                  │
│    ├── Thin delegates to constants.ts functions                 │
│    ├── simulateXPAward(), getActionDisplayName()                │
│    └── initializeGamificationData()                             │
│                                                                 │
│  XPApiService (xpApi.ts)                                        │
│    └── awardXP() ── calls POST /api/gamification/award-xp      │
│                                                                 │
│  NotificationService (notifications.ts)                         │
│    ├── xpGained(), batchedXPGained(), xpAwardResult()           │
│    ├── badgeEarned(), levelUp(), streakMilestone()              │
│    └── General toast helpers (success, error, etc.)             │
│                                                                 │
│  ProgressIndicatorsService (progressIndicators.ts)              │
│    ├── getProgressSuggestions()                                  │
│    └── getMotivationalMessages()                                │
│                                                                 │
│  QuestService (quests.ts) ── client-side quest CRUD + caching   │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### API Routes

| Route | Method | Purpose |
|---|---|---|
| `/api/gamification` | GET | Fetch user's full gamification data + badge progress |
| `/api/gamification/award-xp` | POST | Award XP for an action (rate limited: 10/min) |
| `/api/quests` | GET/POST | List/create quests (awards `QUEST_CREATED` XP on create) |
| `/api/quests/[questId]` | PUT/DELETE | Update/delete quest (awards XP on state transitions) |
| `/api/reviews` | GET/POST | List/create reviews (awards `REVIEW_INTERACTION` XP) |
| `/api/reviews/[reviewId]` | PUT/DELETE | Update/delete reviews |

### XP Award Flow

```
User Action (e.g., creates a quest)
  │
  ▼
API Route (POST /api/quests)
  │
  ▼
XPService.awardXP(userId, XPAction.QUEST_CREATED)
  │
  ▼
GamificationPersistenceService.awardXPAtomic()
  ├── Creates backup of current state
  ├── Validates current gamification data
  ├── Calculates XP to award
  ├── Updates level from new XP total
  ├── Records XP transaction in history
  ├── Updates activity counts
  ├── BadgeService.checkAndAwardBadges()
  ├── Validates updated data
  └── Atomic DB write (optimistic concurrency)
  │
  ▼
Returns XPAwardResult { xpAwarded, totalXP, levelUp, newLevel, badgesEarned }
  │
  ▼
Client receives response
  │
  ▼
GamificationClientService.handleXPAwardResult()
  │
  ▼
NotificationService → Toast notifications (XP gained, badge earned, level up)
```

### UI Components

```
Dashboard ProgressTab (src/components/dashboard/ProgressTab.tsx)
  └── GamificationDisplay (src/components/dashboard/GamificationDisplay.tsx)
        ├── XPProgress ── level, XP bar, recent transactions
        ├── BadgeCollection ── earned/unearned badges with progress
        ├── ProgressIndicators ── smart suggestions for what to do next
        └── Activity summary stats
```

### Key Files Index

| File | Purpose |
|---|---|
| `src/types/gamification.ts` | All type definitions and enums |
| `src/lib/gamification/constants.ts` | Shared constants, pure functions (single source of truth) |
| `src/lib/services/xp.ts` | Server-side XP operations (DB access) |
| `src/lib/services/xpClient.ts` | Client-side XP calculations (delegates to constants) |
| `src/lib/services/badges.ts` | Badge definitions and evaluation |
| `src/lib/services/gamificationPersistence.ts` | Atomic DB operations, backup, recovery |
| `src/lib/services/notifications.ts` | Toast notification system (including gamification notifications) |
| `src/lib/services/progressIndicators.ts` | Smart progression suggestions |
| `src/lib/services/quests.ts` | Client-side quest CRUD + caching |
| `src/lib/services/xpApi.ts` | Client-side API wrapper for XP award calls |
| `src/lib/models/server/user.ts` | Mongoose schema (gamification embedded) |
| `src/app/api/gamification/route.ts` | GET gamification data API |
| `src/app/api/gamification/award-xp/route.ts` | POST award XP API |
| `src/components/dashboard/GamificationDisplay.tsx` | Main gamification UI |
| `src/components/dashboard/XPProgress.tsx` | XP/level progress display |
| `src/components/dashboard/BadgeCollection.tsx` | Badge grid with progress |
| `src/components/dashboard/ProgressIndicators.tsx` | Suggestion cards |

---

## Known Issues & Duplication

The major duplication issues have been resolved. See the "Refactoring Log" section below.

---

## Refactoring Log

The following changes were made to centralize and clean up the gamification system:

### 1. Created shared constants module
`src/lib/gamification/constants.ts` — single source of truth for XP values, level thresholds, level titles, action display names, and all pure calculation functions (`calculateLevel`, `getXPForNextLevel`, `calculateStreakBonus`, `calculateLevelProgress`, `formatXP`, `createDefaultGamificationData`, `updateActivityCounts`).

### 2. Eliminated duplicated constants and functions
- `XPService` (server) now imports from `constants.ts` instead of defining its own `XP_VALUES`, `LEVEL_THRESHOLDS`, `calculateLevel()`, etc.
- `XPClientService` (client) now delegates to `constants.ts` for all calculations.
- `GamificationPersistenceService` now imports from `constants.ts` instead of calling back into `XPService` (which also broke a circular dependency).

### 3. Removed legacy code
- Deleted `XPService.awardXPLegacy()` — unused deprecated method that bypassed atomic operations.
- Removed duplicated `updateActivityCounts()` and `initializeGamificationData()` from both `XPService` and `GamificationPersistenceService`.

### 4. Deleted duplicate API route
- Removed `POST /api/xp/award` — the canonical endpoint is `POST /api/gamification/award-xp`.
- Updated `XPApiService` to point to `/api/gamification/award-xp`.

### 5. Removed pass-through service
- Deleted `GamificationClientService` (`gamificationClient.ts`) — it was a thin wrapper around `NotificationService` with no added logic.
- Updated `CommandCenterTab` and `QuestService` to call `NotificationService` directly.
- Removed associated test files (`gamificationClient.test.ts`, `gamificationNotifications.integration.test.ts`).

### 6. Cleaned up imports
- `ProgressIndicatorsService` now imports from `constants.ts` instead of `XPClientService`.
