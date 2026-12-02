import {
  AchievementNodeInput,
  assignLeagueAndRival,
  calculateFocusSessionReward,
  canActivateRestShield,
  evaluateAchievementTree,
  evaluateCounterProgress,
  evaluateDailyQuests,
  evaluateDailyWellnessLoad,
  rollCriticalBonus,
} from './neuro-gamification.fp';
import { isErr, isOk } from './fp-utils';

describe('Neuro-Gamification Pure FP Engine (neuro-gamification.fp)', () => {
  // ==========================================
  // 1. DOPAMINE — evaluateCounterProgress
  // ==========================================
  describe('evaluateCounterProgress', () => {
    it('should detect a single newly crossed milestone (+5 XP) and freeze outputs', () => {
      const result = evaluateCounterProgress(20, 10, 100);

      expect(result).toEqual({
        nextValue: 30,
        progressPercent: 30,
        crossedMilestones: [25],
        milestoneBonusXp: 5,
        isCompleted: false,
      });
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.crossedMilestones)).toBe(true);
    });

    it('should detect multiple crossed milestones in a single large delta (+15 XP)', () => {
      const result = evaluateCounterProgress(10, 70, 100);

      expect(result).toEqual({
        nextValue: 80,
        progressPercent: 80,
        crossedMilestones: [25, 50, 75],
        milestoneBonusXp: 15,
        isCompleted: false,
      });
    });

    it('should clamp nextValue at targetValue and mark completed without re-triggering passed milestones', () => {
      const result = evaluateCounterProgress(80, 50, 100);

      expect(result).toEqual({
        nextValue: 100,
        progressPercent: 100,
        crossedMilestones: [],
        milestoneBonusXp: 0,
        isCompleted: true,
      });
    });

    it('should grant zero milestone rewards when delta is zero or negative and clamp at 0', () => {
      const decremented = evaluateCounterProgress(30, -50, 100);
      expect(decremented).toEqual({
        nextValue: 0,
        progressPercent: 0,
        crossedMilestones: [],
        milestoneBonusXp: 0,
        isCompleted: false,
      });

      const unchanged = evaluateCounterProgress(50, 0, 100);
      expect(unchanged.crossedMilestones).toEqual([]);
      expect(unchanged.milestoneBonusXp).toBe(0);
    });

    it('should handle non-positive targetValue defensively without NaN', () => {
      const result = evaluateCounterProgress(5, 10, 0);

      expect(result).toEqual({
        nextValue: 0,
        progressPercent: 0,
        crossedMilestones: [],
        milestoneBonusXp: 0,
        isCompleted: false,
      });
      expect(Object.isFrozen(result)).toBe(true);
    });
  });

  // ==========================================
  // 2. DOPAMINE — rollCriticalBonus
  // ==========================================
  describe('rollCriticalBonus', () => {
    it('should trigger critical bonus when randomRoll < 0.15 with 30% XP and clamped coins', () => {
      const result = rollCriticalBonus(100, 40, 0.14);

      expect(result).toEqual({
        isCritical: true,
        bonusXp: 30,
        bonusCoins: 12,
      });
      expect(Object.isFrozen(result)).toBe(true);
    });

    it('should clamp critical bonusCoins between minimum 5 and maximum 25', () => {
      const lowCoins = rollCriticalBonus(50, 5, 0.01);
      expect(lowCoins).toEqual({
        isCritical: true,
        bonusXp: 15,
        bonusCoins: 5,
      });

      const highCoins = rollCriticalBonus(200, 200, 0.05);
      expect(highCoins).toEqual({
        isCritical: true,
        bonusXp: 60,
        bonusCoins: 25,
      });
    });

    it('should not trigger critical bonus when randomRoll >= 0.15 (boundary included)', () => {
      const atBoundary = rollCriticalBonus(100, 50, 0.15);
      expect(atBoundary).toEqual({
        isCritical: false,
        bonusXp: 0,
        bonusCoins: 0,
      });
      expect(Object.isFrozen(atBoundary)).toBe(true);

      const aboveBoundary = rollCriticalBonus(100, 50, 0.99);
      expect(aboveBoundary.isCritical).toBe(false);
    });
  });

  // ==========================================
  // 3. DOPAMINE — evaluateAchievementTree
  // ==========================================
  describe('evaluateAchievementTree', () => {
    const sampleNodes: readonly AchievementNodeInput[] = Object.freeze([
      {
        id: 'n-mastery-1',
        code: 'MAST_1',
        branch: 'MASTERY',
        tier: 1,
        title: 'Maestro I',
        description: 'Alcanza nivel 5',
        iconName: 'crown',
        metricKey: 'level',
        targetValue: 5,
        xpReward: 100,
        coinReward: 50,
        parentCode: null,
        positionX: 300,
        positionY: 0,
      },
      {
        id: 'n-dop-2',
        code: 'DOP_2',
        branch: 'DOPAMINE',
        tier: 2,
        title: 'Impulso II',
        description: 'Completa 10 actividades',
        iconName: 'bolt',
        metricKey: 'activitiesCompleted',
        targetValue: 10,
        xpReward: 80,
        coinReward: 30,
        parentCode: 'DOP_1',
        positionX: 0,
        positionY: 120,
      },
      {
        id: 'n-gaba-1',
        code: 'GABA_1',
        branch: 'GABA',
        tier: 1,
        title: 'Calma I',
        description: 'Usa 1 escudo de descanso',
        iconName: 'shield',
        metricKey: 'restShieldsUsed',
        targetValue: 1,
        xpReward: 50,
        coinReward: 20,
        parentCode: null,
        positionX: 200,
        positionY: 0,
      },
      {
        id: 'n-dop-1',
        code: 'DOP_1',
        branch: 'DOPAMINE',
        tier: 1,
        title: 'Impulso I',
        description: 'Completa 3 actividades',
        iconName: 'spark',
        metricKey: 'activitiesCompleted',
        targetValue: 3,
        xpReward: 40,
        coinReward: 15,
        parentCode: null,
        positionX: 0,
        positionY: 0,
      },
      {
        id: 'n-nor-1',
        code: 'NOR_1',
        branch: 'NORADRENALINE',
        tier: 1,
        title: 'Foco I',
        description: 'Acumula 60 min de foco',
        iconName: 'target',
        metricKey: 'focusMinutes',
        targetValue: 60,
        xpReward: 60,
        coinReward: 25,
        parentCode: null,
        positionX: 100,
        positionY: 0,
      },
    ]);

    it('should sort deterministically by branch order and tier without mutating input array', () => {
      const originalOrder = sampleNodes.map((n) => n.code);
      const result = evaluateAchievementTree(sampleNodes, {}, new Set());

      expect(result.map((n) => n.code)).toEqual([
        'DOP_1',
        'DOP_2',
        'NOR_1',
        'GABA_1',
        'MAST_1',
      ]);
      expect(sampleNodes.map((n) => n.code)).toEqual(originalOrder);
      expect(Object.isFrozen(result)).toBe(true);
      result.forEach((node) => expect(Object.isFrozen(node)).toBe(true));
    });

    it('should block claiming a child node until its parent node is claimed', () => {
      const metrics = { activitiesCompleted: 12 };
      const withoutParentClaim = evaluateAchievementTree(
        sampleNodes,
        metrics,
        new Set(),
      );

      const dop1 = withoutParentClaim.find((n) => n.code === 'DOP_1')!;
      const dop2 = withoutParentClaim.find((n) => n.code === 'DOP_2')!;

      expect(dop1.isUnlocked).toBe(true);
      expect(dop1.parentClaimed).toBe(true);
      expect(dop1.canClaim).toBe(true);

      expect(dop2.isUnlocked).toBe(true);
      expect(dop2.progressPercent).toBe(100);
      expect(dop2.parentClaimed).toBe(false);
      expect(dop2.canClaim).toBe(false);

      const withParentClaim = evaluateAchievementTree(
        sampleNodes,
        metrics,
        new Set(['n-dop-1']),
      );
      const dop1After = withParentClaim.find((n) => n.code === 'DOP_1')!;
      const dop2After = withParentClaim.find((n) => n.code === 'DOP_2')!;

      expect(dop1After.isClaimed).toBe(true);
      expect(dop1After.canClaim).toBe(false);
      expect(dop2After.parentClaimed).toBe(true);
      expect(dop2After.canClaim).toBe(true);
    });

    it('should compute partial progress and handle missing or negative metrics safely', () => {
      const result = evaluateAchievementTree(
        sampleNodes,
        { focusMinutes: 30, level: -2 },
        new Set(),
      );

      const nor1 = result.find((n) => n.code === 'NOR_1')!;
      const mast1 = result.find((n) => n.code === 'MAST_1')!;

      expect(nor1.currentValue).toBe(30);
      expect(nor1.progressPercent).toBe(50);
      expect(nor1.isUnlocked).toBe(false);
      expect(nor1.canClaim).toBe(false);

      expect(mast1.currentValue).toBe(0);
      expect(mast1.progressPercent).toBe(0);
    });
  });

  // ==========================================
  // 4. NORADRENALINE — calculateFocusSessionReward
  // ==========================================
  describe('calculateFocusSessionReward', () => {
    it('should calculate baseXp, 20% focusBonusXp, totalXp, and coins for valid completed sessions (>= 80% actual)', () => {
      const result = calculateFocusSessionReward(25, 20, true);

      expect(result).toEqual({
        eligible: true,
        baseXp: 50,
        focusBonusXp: 10,
        totalXp: 60,
        coins: 13,
      });
      expect(Object.isFrozen(result)).toBe(true);
    });

    it('should enforce minimum 5 coins on short 5-minute sessions and support max 90-minute sessions', () => {
      const minSession = calculateFocusSessionReward(5, 5, true);
      expect(minSession).toEqual({
        eligible: true,
        baseXp: 10,
        focusBonusXp: 2,
        totalXp: 12,
        coins: 5,
      });

      const maxSession = calculateFocusSessionReward(90, 90, true);
      expect(maxSession).toEqual({
        eligible: true,
        baseXp: 180,
        focusBonusXp: 36,
        totalXp: 216,
        coins: 45,
      });
    });

    it('should return ineligible zero rewards for out-of-range duration, abandoned sessions, or < 80% completion', () => {
      const zero = {
        eligible: false,
        baseXp: 0,
        focusBonusXp: 0,
        totalXp: 0,
        coins: 0,
      };

      expect(calculateFocusSessionReward(4, 4, true)).toEqual(zero);
      expect(calculateFocusSessionReward(91, 91, true)).toEqual(zero);
      expect(calculateFocusSessionReward(25, 25, false)).toEqual(zero);
      expect(calculateFocusSessionReward(25, 19, true)).toEqual(zero);
      expect(Object.isFrozen(calculateFocusSessionReward(25, 10, false))).toBe(
        true,
      );
    });
  });

  // ==========================================
  // 5. NORADRENALINE — evaluateDailyQuests
  // ==========================================
  describe('evaluateDailyQuests', () => {
    it('should compute exact secondsUntilReset to next UTC midnight and evaluate 3 quests', () => {
      const now = new Date('2026-12-01T22:30:00.000Z');
      const result = evaluateDailyQuests(1, 30, 0, now);

      expect(result.secondsUntilReset).toBe(5400); // 1h 30m
      expect(result.quests).toHaveLength(3);

      expect(result.quests[0]).toMatchObject({
        id: 'daily_impulse',
        title: 'Impulso Diario',
        current: 1,
        target: 2,
        progressPercent: 50,
        isCompleted: false,
        xpReward: 40,
        coinReward: 15,
        category: 'DOPAMINE',
      });
      expect(result.quests[1]).toMatchObject({
        id: 'deep_focus',
        title: 'Foco Profundo',
        current: 30,
        target: 25,
        progressPercent: 100,
        isCompleted: true,
        xpReward: 50,
        coinReward: 20,
        category: 'NORADRENALINE',
      });
      expect(result.quests[2]).toMatchObject({
        id: 'counter_goal',
        title: 'Meta Cuantitativa',
        current: 0,
        target: 1,
        progressPercent: 0,
        isCompleted: false,
        xpReward: 35,
        coinReward: 15,
        category: 'DOPAMINE',
      });

      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.quests)).toBe(true);
      result.quests.forEach((q) => expect(Object.isFrozen(q)).toBe(true));
    });

    it('should compute UTC reset accurately at year boundary and exact midnight', () => {
      const yearEnd = new Date('2026-12-31T23:59:15.000Z');
      expect(evaluateDailyQuests(2, 25, 1, yearEnd).secondsUntilReset).toBe(45);

      const exactMidnight = new Date('2026-12-01T00:00:00.000Z');
      expect(
        evaluateDailyQuests(0, 0, 0, exactMidnight).secondsUntilReset,
      ).toBe(86400);
    });
  });

  // ==========================================
  // 6. NORADRENALINE — assignLeagueAndRival
  // ==========================================
  describe('assignLeagueAndRival', () => {
    const entries = Object.freeze([
      { userId: 'u-bronze', username: 'novato', xp: 120, level: 2 },
      { userId: 'u-legend', username: 'leyenda', xp: 1600, level: 5 },
      { userId: 'u-silver', username: 'plata', xp: 150, level: 2 },
      { userId: 'u-diamond', username: 'diamante', xp: 900, level: 4 },
      { userId: 'u-gold', username: 'oro', xp: 450, level: 3 },
    ]);

    it('should sort by XP descending without mutating input, assign all 5 leagues, top-3 flags, and preserve extra properties', () => {
      const originalIds = entries.map((e) => e.userId);
      const result = assignLeagueAndRival(entries, 'u-gold');

      expect(entries.map((e) => e.userId)).toEqual(originalIds);
      expect(
        result.entries.map((e) => ({
          userId: e.userId,
          rank: e.rank,
          league: e.league,
          isTopThree: e.isTopThree,
          level: e.level,
        })),
      ).toEqual([
        { userId: 'u-legend', rank: 1, league: 'LEGEND', isTopThree: true, level: 5 },
        { userId: 'u-diamond', rank: 2, league: 'DIAMOND', isTopThree: true, level: 4 },
        { userId: 'u-gold', rank: 3, league: 'GOLD', isTopThree: true, level: 3 },
        { userId: 'u-silver', rank: 4, league: 'SILVER', isTopThree: false, level: 2 },
        { userId: 'u-bronze', rank: 5, league: 'BRONZE', isTopThree: false, level: 2 },
      ]);

      expect(result.myStanding).toEqual({
        rank: 3,
        league: 'GOLD',
        xp: 450,
        xpToNextRank: 450,
        rivalUsername: 'diamante',
      });

      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.entries)).toBe(true);
      expect(Object.isFrozen(result.myStanding)).toBe(true);
      result.entries.forEach((e) => expect(Object.isFrozen(e)).toBe(true));
    });

    it('should set xpToNextRank to 0 and rivalUsername to null for rank #1', () => {
      const result = assignLeagueAndRival(entries, 'u-legend');

      expect(result.myStanding).toEqual({
        rank: 1,
        league: 'LEGEND',
        xp: 1600,
        xpToNextRank: 0,
        rivalUsername: null,
      });
    });

    it('should return myStanding as null when currentUserId is not present in entries', () => {
      const result = assignLeagueAndRival(entries, 'u-unknown');
      expect(result.myStanding).toBeNull();
    });
  });

  // ==========================================
  // 7. GABA — evaluateDailyWellnessLoad
  // ==========================================
  describe('evaluateDailyWellnessLoad', () => {
    it('should return OPTIMAL when daily load is within healthy limits', () => {
      const result = evaluateDailyWellnessLoad(4, 74);

      expect(result.status).toBe('OPTIMAL');
      expect(result.recommendBreak).toBe(false);
      expect(result.todayCompletions).toBe(4);
      expect(result.todayFocusMinutes).toBe(74);
      expect(result.message.length).toBeGreaterThan(0);
      expect(Object.isFrozen(result)).toBe(true);
    });

    it('should return HIGH when completions >= 5 or focusMinutes >= 75', () => {
      const byCompletions = evaluateDailyWellnessLoad(5, 20);
      expect(byCompletions.status).toBe('HIGH');
      expect(byCompletions.recommendBreak).toBe(false);

      const byFocus = evaluateDailyWellnessLoad(1, 75);
      expect(byFocus.status).toBe('HIGH');
      expect(byFocus.recommendBreak).toBe(false);
    });

    it('should return REST_RECOMMENDED with recommendBreak true when completions >= 8 or focusMinutes >= 120', () => {
      const byCompletions = evaluateDailyWellnessLoad(8, 30);
      expect(byCompletions.status).toBe('REST_RECOMMENDED');
      expect(byCompletions.recommendBreak).toBe(true);

      const byFocus = evaluateDailyWellnessLoad(2, 120);
      expect(byFocus.status).toBe('REST_RECOMMENDED');
      expect(byFocus.recommendBreak).toBe(true);
      expect(Object.isFrozen(byFocus)).toBe(true);
    });
  });

  // ==========================================
  // 8. GABA — canActivateRestShield
  // ==========================================
  describe('canActivateRestShield', () => {
    const now = new Date('2026-12-01T15:00:00.000Z');

    it('should return Err when restShields <= 0', () => {
      const resZero = canActivateRestShield(0, null, now);
      expect(isErr(resZero)).toBe(true);
      expect(Object.isFrozen(resZero)).toBe(true);

      const resNeg = canActivateRestShield(-1, null, now);
      expect(isErr(resNeg)).toBe(true);
    });

    it('should return Err when a rest shield was already used on the same UTC calendar day', () => {
      const earlierSameUtcDay = new Date('2026-12-01T00:05:00.000Z');
      const res = canActivateRestShield(2, earlierSameUtcDay, now);

      expect(isErr(res)).toBe(true);
      expect(Object.isFrozen(res)).toBe(true);
    });

    it('should return Ok(true) when restShields > 0 and never used or last used on a previous UTC day', () => {
      const neverUsed = canActivateRestShield(1, null, now);
      expect(isOk(neverUsed)).toBe(true);
      if (isOk(neverUsed)) {
        expect(neverUsed.value).toBe(true);
      }
      expect(Object.isFrozen(neverUsed)).toBe(true);

      const yesterdayLateUtc = new Date('2026-11-30T23:59:59.000Z');
      const nextDayEarlyUtc = new Date('2026-12-01T00:00:01.000Z');
      const crossMidnight = canActivateRestShield(
        1,
        yesterdayLateUtc,
        nextDayEarlyUtc,
      );
      expect(isOk(crossMidnight)).toBe(true);
    });
  });
});
