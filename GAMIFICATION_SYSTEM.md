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
│                        SERVER SIDE                              │
│                                                                 │
│  XPService (xp.ts)                                              │
│    ├── awardXP() ──→ delegates to GamificationPersistenceService│
│    ├── awardXPLegacy() ── direct DB update (old path)           │
│    ├── calculateLevel(), getXPForNextLevel()                    │
│    ├── calculateStreakBonus(), updateLoginStreak()               │
│    └── getUserGamificationData()                                │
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
│  ProgressIndicatorsService (progressIndicators.ts)              │
│    ├── getProgressSuggestions()                                  │
│    ├── getSmartSuggestions()                                     │
│    └── getMotivationalMessages()                                │
│                                                                 │
├─────────────────────────────────────────────────────────────────┤
│                        CLIENT SIDE                              │
│                                                                 │
│  XPClientService (xpClient.ts)                                  │
│    ├── calculateLevel(), getXPForNextLevel()  ← DUPLICATED      │
│    ├── calculateStreakBonus()                  ← DUPLICATED      │
│    ├── calculateLevelProgress(), getLevelTitle()                 │
│    ├── simulateXPAward(), formatXP()                            │
│    └── getActionDisplayName()                                   │
│                                                                 │
│  GamificationClientService (gamificationClient.ts)              │
│    ├── handleXPAwardResult() ── shows toast notifications       │
│    ├── handleMultipleXPAwardResults()                           │
│    ├── wrapAPICall() ── auto-handles XP in API responses        │
│    └── Thin wrapper around NotificationService                  │
│                                                                 │
│  NotificationService (notifications.ts)                         │
│    ├── xpGained(), batchedXPGained()                            │
│    ├── badgeEarned(), levelUp(), streakMilestone()              │
│    └── General toast helpers (success, error, etc.)             │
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
| `/api/xp/award` | POST | **Duplicate** XP award endpoint (different response shape) |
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
| `src/lib/services/xp.ts` | Server-side XP operations (DB access) |
| `src/lib/services/xpClient.ts` | Client-side XP calculations (no DB) |
| `src/lib/services/badges.ts` | Badge definitions and evaluation |
| `src/lib/services/gamificationPersistence.ts` | Atomic DB operations, backup, recovery |
| `src/lib/services/gamificationClient.ts` | Client-side notification handling |
| `src/lib/services/notifications.ts` | Toast notification system |
| `src/lib/services/progressIndicators.ts` | Smart progression suggestions |
| `src/lib/services/quests.ts` | Client-side quest CRUD + caching |
| `src/lib/models/server/user.ts` | Mongoose schema (gamification embedded) |
| `src/app/api/gamification/route.ts` | GET gamification data API |
| `src/app/api/gamification/award-xp/route.ts` | POST award XP API |
| `src/app/api/xp/award/route.ts` | POST award XP API (duplicate) |
| `src/components/dashboard/GamificationDisplay.tsx` | Main gamification UI |
| `src/components/dashboard/XPProgress.tsx` | XP/level progress display |
| `src/components/dashboard/BadgeCollection.tsx` | Badge grid with progress |
| `src/components/dashboard/ProgressIndicators.tsx` | Suggestion cards |

---

## Known Issues & Duplication

See the "Refactoring Assessment" section below for a detailed analysis.

---

## Refactoring Assessment

### Problem: The system is spread across too many files with significant duplication

The gamification logic is scattered across **10+ service files** with overlapping responsibilities. Here's what's wrong and what to do about it.

### Issue 1: Duplicated Constants (XP values, level thresholds)

`XP_VALUES` and `LEVEL_THRESHOLDS` are copy-pasted identically in both:
- `src/lib/services/xp.ts` (server)
- `src/lib/services/xpClient.ts` (client)

`calculateLevel()`, `getXPForNextLevel()`, and `calculateStreakBonus()` are also duplicated with identical logic.

**Fix:** Extract shared constants and pure functions into a single `src/lib/gamification/constants.ts` file (no `"server-only"` import, no DB access). Both server and client services import from there.

### Issue 2: Duplicate XP Award API Routes

Two separate endpoints do the same thing:
- `POST /api/gamification/award-xp` — has rate limiting, detailed validation, proper error handling
- `POST /api/xp/award` — simpler, different response shape, less validation

**Fix:** Delete `/api/xp/award` and standardize on `/api/gamification/award-xp`. Update any callers.

### Issue 3: GamificationClientService is a thin pass-through

`GamificationClientService` is almost entirely a wrapper that delegates every call to `NotificationService`. Methods like `showXPGained()`, `showBadgeEarned()`, `showLevelUp()` are one-liners that call the corresponding `NotificationService` method.

**Fix:** Either merge the gamification-specific notification methods directly into the components that use them, or collapse `GamificationClientService` into `NotificationService`. The extra indirection layer adds no value.

### Issue 4: `initializeGamificationData()` duplicated

Default gamification data initialization exists in:
- `XPClientService.initializeGamificationData()`
- `GamificationPersistenceService.initializeGamificationData()`
- `XPService.initializeGamificationData()`

All return the same default object.

**Fix:** Single source of truth in the shared constants file.

### Issue 5: `updateActivityCounts()` duplicated

Activity count update logic exists in both:
- `XPService` (legacy path)
- `GamificationPersistenceService` (atomic path)

**Fix:** Keep only the one in `GamificationPersistenceService` since `awardXP()` already delegates there.

### Issue 6: No centralized gamification directory

Gamification files are mixed into `src/lib/services/` alongside unrelated services (auth, middleware, request). There's no clear boundary.

**Fix:** Move gamification code into `src/lib/gamification/`:

```
src/lib/gamification/
  ├── constants.ts        ← XP values, level thresholds, badge definitions (shared)
  ├── types.ts            ← Re-export from src/types/gamification.ts or move here
  ├── xp.server.ts        ← Server-side XP operations (DB access)
  ├── xp.client.ts        ← Client-side calculations (imports constants.ts)
  ├── badges.ts           ← Badge evaluation logic
  ├── persistence.ts      ← Atomic DB operations
  ├── notifications.ts    ← Gamification-specific notifications (merged from gamificationClient)
  ├── progress.ts         ← Progress suggestions
  └── quests.client.ts    ← Client-side quest service
```

### Issue 7: Legacy code path still exists

`XPService.awardXPLegacy()` is a non-atomic direct DB update that bypasses the persistence service. It's unclear if anything still calls it.

**Fix:** Audit callers. If nothing uses it, delete it. If something does, migrate it to use `awardXP()` (which delegates to the atomic path).

### Summary: Does it need a refactor?

**Yes, but it's a moderate refactor, not a rewrite.** The core logic is sound — the XP/level/badge/streak mechanics work correctly. The problems are organizational:

1. **Duplication** — constants and pure functions are copy-pasted across server/client boundaries
2. **No clear module boundary** — gamification files are mixed with unrelated services
3. **Unnecessary abstraction layers** — `GamificationClientService` adds indirection without value
4. **Dead/duplicate code** — legacy XP path, duplicate API route

The recommended approach:
1. Create `src/lib/gamification/constants.ts` with shared constants and pure functions
2. Move gamification services into `src/lib/gamification/`
3. Delete the duplicate `/api/xp/award` route
4. Merge `GamificationClientService` into `NotificationService`
5. Remove `awardXPLegacy()` if unused
6. Have both `xp.ts` and `xpClient.ts` import from `constants.ts` instead of duplicating
