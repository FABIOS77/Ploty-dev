/**
 * Pure Functional Neuro-Gamification Engine for Ploty
 *
 * Covers three neurochemical pillars with 100% pure, deterministic, side-effect-free functions:
 * - Dopamine: micro-milestones on counters, variable critical bonuses, achievement skill tree.
 * - Noradrenaline: focus session rewards, daily quests with UTC reset, competitive leagues & rivals.
 * - GABA: daily wellness load monitoring, rest shield activation guard.
 *
 * Strictly immutable: zero in-place mutations, zero external I/O, zero implicit clock/RNG calls,
 * and every returned structure is frozen with Object.freeze.
 */

import { Result, err, ok } from './fp-utils';

// ==========================================
// CONSTANTS
// ==========================================

export const COUNTER_MILESTONES: readonly number[] = Object.freeze([25, 50, 75]);
export const COUNTER_MILESTONE_BONUS_XP = 5;
export const CRITICAL_BONUS_THRESHOLD = 0.15;
export const FOCUS_MIN_PLANNED_MINUTES = 5;
export const FOCUS_MAX_PLANNED_MINUTES = 90;
export const FOCUS_COMPLETION_RATIO = 0.8;

const ACHIEVEMENT_BRANCH_ORDER: Readonly<Record<string, number>> = Object.freeze({
  DOPAMINE: 0,
  NORADRENALINE: 1,
  GABA: 2,
  MASTERY: 3,
});

// ==========================================
// TYPES & INTERFACES
// ==========================================

export interface CounterProgressEvaluation {
  readonly nextValue: number;
  readonly progressPercent: number;
  readonly crossedMilestones: readonly number[];
  readonly milestoneBonusXp: number;
  readonly isCompleted: boolean;
}

export interface CriticalBonusResult {
  readonly isCritical: boolean;
  readonly bonusXp: number;
  readonly bonusCoins: number;
}

export type AchievementBranch =
  | 'DOPAMINE'
  | 'NORADRENALINE'
  | 'GABA'
  | 'MASTERY'
  | (string & {});

export interface AchievementNodeInput {
  readonly id: string;
  readonly code: string;
  readonly branch: AchievementBranch;
  readonly tier: number;
  readonly title: string;
  readonly description: string;
  readonly iconName: string;
  readonly metricKey: string;
  readonly targetValue: number;
  readonly xpReward: number;
  readonly coinReward: number;
  readonly parentCode: string | null;
  readonly positionX: number;
  readonly positionY: number;
}

export interface AchievementNodeEvaluationFields {
  readonly currentValue: number;
  readonly progressPercent: number;
  readonly isUnlocked: boolean;
  readonly isClaimed: boolean;
  readonly parentClaimed: boolean;
  readonly canClaim: boolean;
}

export type EvaluatedAchievementNode<
  T extends AchievementNodeInput = AchievementNodeInput,
> = Readonly<T & AchievementNodeEvaluationFields>;

export interface FocusSessionReward {
  readonly eligible: boolean;
  readonly baseXp: number;
  readonly focusBonusXp: number;
  readonly totalXp: number;
  readonly coins: number;
}

export type DailyQuestId = 'daily_impulse' | 'deep_focus' | 'counter_goal';
export type DailyQuestCategory = 'DOPAMINE' | 'NORADRENALINE' | 'GABA';

export interface DailyQuestItem {
  readonly id: DailyQuestId;
  readonly title: string;
  readonly description: string;
  readonly current: number;
  readonly target: number;
  readonly progressPercent: number;
  readonly isCompleted: boolean;
  readonly xpReward: number;
  readonly coinReward: number;
  readonly category: DailyQuestCategory;
}

export interface DailyQuestsEvaluation {
  readonly secondsUntilReset: number;
  readonly quests: readonly DailyQuestItem[];
}

export type LeagueTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'DIAMOND' | 'LEGEND';

export interface LeaderboardInputEntry {
  readonly userId: string;
  readonly username: string;
  readonly xp: number;
}

export type RankedLeaderboardEntry<
  T extends LeaderboardInputEntry = LeaderboardInputEntry,
> = Readonly<
  T & {
    readonly rank: number;
    readonly league: LeagueTier;
    readonly isTopThree: boolean;
  }
>;

export interface UserLeagueStanding {
  readonly rank: number;
  readonly league: LeagueTier;
  readonly xp: number;
  readonly xpToNextRank: number;
  readonly rivalUsername: string | null;
}

export interface LeagueLeaderboardEvaluation<
  T extends LeaderboardInputEntry = LeaderboardInputEntry,
> {
  readonly entries: readonly RankedLeaderboardEntry<T>[];
  readonly myStanding: UserLeagueStanding | null;
}

export type WellnessLoadStatus = 'OPTIMAL' | 'HIGH' | 'REST_RECOMMENDED';

export interface DailyWellnessLoadEvaluation {
  readonly status: WellnessLoadStatus;
  readonly message: string;
  readonly todayCompletions: number;
  readonly todayFocusMinutes: number;
  readonly recommendBreak: boolean;
}

// ==========================================
// INTERNAL PURE HELPERS
// ==========================================

const clampPercent = (value: number): number =>
  Math.min(100, Math.max(0, value));

const getBranchOrderRank = (branch: string): number =>
  branch in ACHIEVEMENT_BRANCH_ORDER ? ACHIEVEMENT_BRANCH_ORDER[branch] : 4;

const resolveLeagueTier = (xp: number): LeagueTier => {
  if (xp >= 1500) return 'LEGEND';
  if (xp >= 900) return 'DIAMOND';
  if (xp >= 450) return 'GOLD';
  if (xp >= 150) return 'SILVER';
  return 'BRONZE';
};

const isSameUtcCalendarDay = (a: Date, b: Date): boolean =>
  a.getUTCFullYear() === b.getUTCFullYear() &&
  a.getUTCMonth() === b.getUTCMonth() &&
  a.getUTCDate() === b.getUTCDate();

// ==========================================
// 1. DOPAMINE — COUNTER PROGRESS & MICRO-MILESTONES
// ==========================================

/**
 * Purely evaluates counter progression, newly crossed micro-milestones ([25%, 50%, 75%]),
 * micro-milestone bonus XP (+5 XP per crossed threshold), and completion status.
 */
export const evaluateCounterProgress = (
  currentValue: number,
  delta: number,
  targetValue: number,
): Readonly<CounterProgressEvaluation> => {
  if (!Number.isFinite(targetValue) || targetValue <= 0) {
    return Object.freeze({
      nextValue: 0,
      progressPercent: 0,
      crossedMilestones: Object.freeze([]),
      milestoneBonusXp: 0,
      isCompleted: false,
    });
  }

  const safeCurrent = Number.isFinite(currentValue) ? currentValue : 0;
  const safeDelta = Number.isFinite(delta) ? delta : 0;
  const nextValue = Math.max(0, Math.min(targetValue, safeCurrent + safeDelta));

  const previousPercent = clampPercent(
    Math.floor((safeCurrent * 100) / targetValue),
  );
  const nextPercent = clampPercent(Math.floor((nextValue * 100) / targetValue));

  const crossedMilestones = Object.freeze(
    safeDelta > 0
      ? COUNTER_MILESTONES.filter(
          (milestone) =>
            previousPercent < milestone && nextPercent >= milestone,
        )
      : [],
  );

  const milestoneBonusXp =
    crossedMilestones.length * COUNTER_MILESTONE_BONUS_XP;

  return Object.freeze({
    nextValue,
    progressPercent: nextPercent,
    crossedMilestones,
    milestoneBonusXp,
    isCompleted: nextValue >= targetValue,
  });
};

// ==========================================
// 2. DOPAMINE — VARIABLE CRITICAL BONUS
// ==========================================

/**
 * Purely evaluates a variable critical bonus (15% chance when randomRoll < 0.15).
 * Randomness is injected via `randomRoll` in [0, 1) to preserve full determinism.
 */
export const rollCriticalBonus = (
  baseXp: number,
  baseCoins: number,
  randomRoll: number,
): Readonly<CriticalBonusResult> => {
  if (Number.isFinite(randomRoll) && randomRoll < CRITICAL_BONUS_THRESHOLD) {
    const safeBaseXp = Number.isFinite(baseXp) ? Math.max(0, baseXp) : 0;
    const safeBaseCoins = Number.isFinite(baseCoins)
      ? Math.max(0, baseCoins)
      : 0;

    return Object.freeze({
      isCritical: true,
      bonusXp: Math.round(safeBaseXp * 0.3),
      bonusCoins: Math.min(25, Math.max(5, Math.round(safeBaseCoins * 0.3))),
    });
  }

  return Object.freeze({
    isCritical: false,
    bonusXp: 0,
    bonusCoins: 0,
  });
};

// ==========================================
// 3. DOPAMINE — ACHIEVEMENT SKILL TREE
// ==========================================

/**
 * Purely evaluates an achievement tree against user metrics and claimed node IDs.
 * Returns a deterministically ordered, frozen array of enriched immutable nodes
 * without mutating the input array.
 */
export const evaluateAchievementTree = <T extends AchievementNodeInput>(
  nodes: readonly T[],
  metrics: Readonly<Record<string, number>>,
  claimedNodeIds: ReadonlySet<string>,
): readonly EvaluatedAchievementNode<T>[] => {
  const nodesByCode = new Map<string, T>(
    nodes.map((node) => [node.code, node]),
  );

  const evaluated = nodes.map((node): EvaluatedAchievementNode<T> => {
    const rawMetric = metrics[node.metricKey] ?? 0;
    const currentValue = Number.isFinite(rawMetric)
      ? Math.max(0, rawMetric)
      : 0;
    const progressPercent =
      node.targetValue > 0
        ? clampPercent(Math.round((currentValue / node.targetValue) * 100))
        : 100;
    const isUnlocked = currentValue >= node.targetValue;
    const isClaimed = claimedNodeIds.has(node.id);

    const parentNode =
      node.parentCode === null ? undefined : nodesByCode.get(node.parentCode);
    const parentClaimed =
      node.parentCode === null
        ? true
        : parentNode !== undefined && claimedNodeIds.has(parentNode.id);

    const canClaim = isUnlocked && !isClaimed && parentClaimed;

    return Object.freeze({
      ...node,
      currentValue,
      progressPercent,
      isUnlocked,
      isClaimed,
      parentClaimed,
      canClaim,
    });
  });

  const sorted = [...evaluated].sort((a, b) => {
    const branchRankDiff =
      getBranchOrderRank(a.branch) - getBranchOrderRank(b.branch);
    if (branchRankDiff !== 0) return branchRankDiff;

    if (a.branch !== b.branch) {
      return a.branch.localeCompare(b.branch);
    }

    if (a.tier !== b.tier) {
      return a.tier - b.tier;
    }

    return a.code.localeCompare(b.code);
  });

  return Object.freeze(sorted);
};

// ==========================================
// 4. NORADRENALINE — FOCUS SESSION REWARD
// ==========================================

/**
 * Purely computes rewards for a deep-focus session.
 * Requires plannedMinutes in [5, 90], completed === true, and actualMinutes >= plannedMinutes * 0.8.
 */
export const calculateFocusSessionReward = (
  plannedMinutes: number,
  actualMinutes: number,
  completed: boolean,
): Readonly<FocusSessionReward> => {
  const isValidRange =
    Number.isFinite(plannedMinutes) &&
    Number.isFinite(actualMinutes) &&
    plannedMinutes >= FOCUS_MIN_PLANNED_MINUTES &&
    plannedMinutes <= FOCUS_MAX_PLANNED_MINUTES;

  if (
    !isValidRange ||
    completed !== true ||
    actualMinutes < plannedMinutes * FOCUS_COMPLETION_RATIO
  ) {
    return Object.freeze({
      eligible: false,
      baseXp: 0,
      focusBonusXp: 0,
      totalXp: 0,
      coins: 0,
    });
  }

  const baseXp = Math.round(plannedMinutes * 2);
  const focusBonusXp = Math.round(baseXp * 0.2);
  const totalXp = baseXp + focusBonusXp;
  const coins = Math.max(5, Math.round(plannedMinutes * 0.5));

  return Object.freeze({
    eligible: true,
    baseXp,
    focusBonusXp,
    totalXp,
    coins,
  });
};

// ==========================================
// 5. NORADRENALINE — DAILY QUESTS & UTC RESET
// ==========================================

/**
 * Purely evaluates the 3 deterministic daily quests and computes seconds remaining
 * until the next UTC midnight from the injected `now` timestamp.
 */
export const evaluateDailyQuests = (
  todayActivityCompletions: number,
  todayFocusMinutes: number,
  todayCounterCompletions: number,
  now: Date,
): Readonly<DailyQuestsEvaluation> => {
  const nextMidnightUtcMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
  );
  const secondsUntilReset = Math.max(
    0,
    Math.floor((nextMidnightUtcMs - now.getTime()) / 1000),
  );

  const safeActivities = Number.isFinite(todayActivityCompletions)
    ? Math.max(0, todayActivityCompletions)
    : 0;
  const safeFocusMinutes = Number.isFinite(todayFocusMinutes)
    ? Math.max(0, todayFocusMinutes)
    : 0;
  const safeCounters = Number.isFinite(todayCounterCompletions)
    ? Math.max(0, todayCounterCompletions)
    : 0;

  const quests: readonly DailyQuestItem[] = Object.freeze([
    Object.freeze({
      id: 'daily_impulse' as const,
      title: 'Impulso Diario',
      description: 'Completa 2 actividades hoy para mantener tu impulso diario',
      current: safeActivities,
      target: 2,
      progressPercent: clampPercent(Math.round((safeActivities / 2) * 100)),
      isCompleted: safeActivities >= 2,
      xpReward: 40,
      coinReward: 15,
      category: 'DOPAMINE' as const,
    }),
    Object.freeze({
      id: 'deep_focus' as const,
      title: 'Foco Profundo',
      description: 'Acumula 25 minutos en sesiones de concentración activa',
      current: safeFocusMinutes,
      target: 25,
      progressPercent: clampPercent(Math.round((safeFocusMinutes / 25) * 100)),
      isCompleted: safeFocusMinutes >= 25,
      xpReward: 50,
      coinReward: 20,
      category: 'NORADRENALINE' as const,
    }),
    Object.freeze({
      id: 'counter_goal' as const,
      title: 'Meta Cuantitativa',
      description: 'Completa 1 actividad con meta de contador hoy',
      current: safeCounters,
      target: 1,
      progressPercent: clampPercent(Math.round((safeCounters / 1) * 100)),
      isCompleted: safeCounters >= 1,
      xpReward: 35,
      coinReward: 15,
      category: 'DOPAMINE' as const,
    }),
  ]);

  return Object.freeze({
    secondsUntilReset,
    quests,
  });
};

// ==========================================
// 6. NORADRENALINE — LEAGUES & RIVALRY
// ==========================================

/**
 * Purely sorts leaderboard entries by XP descending (without mutating input),
 * assigns league tiers, ranks, top-three badges, and calculates the current user's standing
 * relative to their immediate rival above.
 */
export const assignLeagueAndRival = <T extends LeaderboardInputEntry>(
  entries: readonly T[],
  currentUserId: string,
): Readonly<LeagueLeaderboardEvaluation<T>> => {
  const sorted = [...entries].sort((a, b) => b.xp - a.xp);

  const rankedEntries: readonly RankedLeaderboardEntry<T>[] = Object.freeze(
    sorted.map((entry, index): RankedLeaderboardEntry<T> => {
      const rank = index + 1;
      const league = resolveLeagueTier(entry.xp);
      const isTopThree = rank <= 3;

      return Object.freeze({
        ...entry,
        rank,
        league,
        isTopThree,
      });
    }),
  );

  const myIndex = rankedEntries.findIndex(
    (entry) => entry.userId === currentUserId,
  );

  if (myIndex === -1) {
    return Object.freeze({
      entries: rankedEntries,
      myStanding: null,
    });
  }

  const me = rankedEntries[myIndex];
  const rival = myIndex > 0 ? rankedEntries[myIndex - 1] : null;

  const myStanding: UserLeagueStanding = Object.freeze({
    rank: me.rank,
    league: me.league,
    xp: me.xp,
    xpToNextRank: rival ? Math.max(0, rival.xp - me.xp) : 0,
    rivalUsername: rival ? rival.username : null,
  });

  return Object.freeze({
    entries: rankedEntries,
    myStanding,
  });
};

// ==========================================
// 7. GABA — DAILY WELLNESS LOAD
// ==========================================

/**
 * Purely evaluates daily cognitive/activity load to prevent burnout
 * and encourage calm, sustainable pacing.
 */
export const evaluateDailyWellnessLoad = (
  todayCompletions: number,
  todayFocusMinutes: number,
): Readonly<DailyWellnessLoadEvaluation> => {
  const safeCompletions = Number.isFinite(todayCompletions)
    ? Math.max(0, todayCompletions)
    : 0;
  const safeFocusMinutes = Number.isFinite(todayFocusMinutes)
    ? Math.max(0, todayFocusMinutes)
    : 0;

  if (safeCompletions >= 8 || safeFocusMinutes >= 120) {
    return Object.freeze({
      status: 'REST_RECOMMENDED' as const,
      message:
        'Has tenido una jornada intensa. Tómate un descanso consciente para consolidar lo logrado y cuidar tu energía.',
      todayCompletions: safeCompletions,
      todayFocusMinutes: safeFocusMinutes,
      recommendBreak: true,
    });
  }

  if (safeCompletions >= 5 || safeFocusMinutes >= 75) {
    return Object.freeze({
      status: 'HIGH' as const,
      message:
        'Llevas un ritmo alto hoy. Haz pausas breves y respira hondo entre bloques para mantener el equilibrio.',
      todayCompletions: safeCompletions,
      todayFocusMinutes: safeFocusMinutes,
      recommendBreak: false,
    });
  }

  return Object.freeze({
    status: 'OPTIMAL' as const,
    message:
      'Tu carga diaria está en un ritmo saludable y sostenible. Sigue avanzando con calma.',
    todayCompletions: safeCompletions,
    todayFocusMinutes: safeFocusMinutes,
    recommendBreak: false,
  });
};

// ==========================================
// 8. GABA — REST SHIELD GUARD (RESULT/EITHER)
// ==========================================

/**
 * Purely checks whether a user can activate a Rest Shield on the given UTC day.
 * Fails if no rest shields remain or if one was already used on the same UTC calendar day.
 */
export const canActivateRestShield = (
  restShields: number,
  lastUsedAt: Date | null,
  now: Date,
): Result<true, string> => {
  if (!Number.isFinite(restShields) || restShields <= 0) {
    return Object.freeze(err('No tienes escudos de descanso disponibles'));
  }

  if (lastUsedAt !== null && isSameUtcCalendarDay(lastUsedAt, now)) {
    return Object.freeze(
      err('Ya utilizaste un escudo de descanso en el día de hoy'),
    );
  }

  return Object.freeze(ok(true as const));
};
