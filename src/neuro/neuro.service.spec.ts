import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AchievementBranch, FocusSessionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NeuroService } from './neuro.service';

describe('NeuroService Unit Tests', () => {
  let service: NeuroService;
  let prisma: any;

  const mockUser = {
    id: 'user-1',
    email: 'neuro@ploty.app',
    username: 'neuro_player',
    avatarUrl: null,
    xp: 80,
    level: 1,
    coins: 50,
    currentStreak: 3,
    longestStreak: 5,
    restShields: 2,
    lastRestShieldUsedAt: null,
    zenSessionsCompleted: 1,
    focusMinutesTotal: 45,
    equippedThemeId: null,
    equippedMedalId: null,
    equippedFrameId: null,
    equippedTitleId: null,
    equippedTheme: null,
    equippedMedal: null,
    equippedFrame: null,
    equippedTitle: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      activity: {
        findUnique: jest.fn(),
      },
      activityLog: {
        count: jest.fn(),
      },
      focusSession: {
        aggregate: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      achievementNode: {
        findMany: jest.fn(),
      },
      userAchievement: {
        findMany: jest.fn(),
        create: jest.fn(),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        return callback(prisma);
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [NeuroService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<NeuroService>(NeuroService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  describe('getStatus', () => {
    it('should aggregate wellness load, daily quests, and active focus session', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        restShields: 2,
        lastRestShieldUsedAt: null,
        zenSessionsCompleted: 1,
        focusMinutesTotal: 45,
      });
      prisma.activityLog.count
        .mockResolvedValueOnce(5) // todayActivityCompletions -> HIGH load
        .mockResolvedValueOnce(1); // todayCounterCompletions
      prisma.focusSession.aggregate.mockResolvedValue({
        _sum: { actualMinutes: 25 },
      });
      prisma.focusSession.findFirst.mockResolvedValue({
        id: 'focus-1',
        userId: 'user-1',
        plannedMinutes: 25,
        status: FocusSessionStatus.ACTIVE,
      });

      const result = await service.getStatus('user-1');

      expect(result.wellness.status).toBe('HIGH');
      expect(result.wellness.todayCompletions).toBe(5);
      expect(result.wellness.todayFocusMinutes).toBe(25);
      expect(result.wellness.restShields).toBe(2);
      expect(result.dailyQuests.quests).toHaveLength(3);
      expect(result.dailyQuests.quests.every((q) => q.isCompleted)).toBe(true);
      expect(result.activeFocusSession?.id).toBe('focus-1');
    });
  });

  describe('Focus sessions (Noradrenaline)', () => {
    it('should abandon previous active sessions and start a new focus session', async () => {
      prisma.activity.findUnique.mockResolvedValue({
        id: 'act-1',
        creatorId: 'user-1',
        assigneeId: null,
        project: null,
      });
      prisma.focusSession.updateMany.mockResolvedValue({ count: 1 });
      prisma.focusSession.create.mockResolvedValue({
        id: 'focus-new',
        userId: 'user-1',
        activityId: 'act-1',
        plannedMinutes: 25,
        status: FocusSessionStatus.ACTIVE,
      });

      const session = await service.startFocusSession('user-1', {
        plannedMinutes: 25,
        activityId: 'act-1',
      });

      expect(prisma.focusSession.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'user-1', status: FocusSessionStatus.ACTIVE },
          data: expect.objectContaining({ status: FocusSessionStatus.ABANDONED }),
        }),
      );
      expect(session.id).toBe('focus-new');
    });

    it('should block IDOR if user starts focus on an unauthorized activity', async () => {
      prisma.activity.findUnique.mockResolvedValue({
        id: 'act-secret',
        creatorId: 'other-user',
        assigneeId: null,
        project: { members: [] },
      });

      await expect(
        service.startFocusSession('user-1', {
          plannedMinutes: 25,
          activityId: 'act-secret',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should complete an active focus session and award eligible XP, coins and focus minutes', async () => {
      prisma.focusSession.findUnique.mockResolvedValue({
        id: 'focus-1',
        userId: 'user-1',
        plannedMinutes: 25,
        status: FocusSessionStatus.ACTIVE,
        startedAt: new Date(Date.now() - 25 * 60000),
      });
      prisma.focusSession.update.mockResolvedValue({
        id: 'focus-1',
        userId: 'user-1',
        plannedMinutes: 25,
        actualMinutes: 25,
        bonusXp: 10,
        status: FocusSessionStatus.COMPLETED,
      });
      prisma.user.findUnique.mockResolvedValue(mockUser);
      // 25 min -> baseXp = 50, focusBonusXp = 10, totalXp = 60, coins = 13
      // user.xp: 80 + 60 = 140 -> level 2
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        xp: 140,
        coins: 63,
        level: 2,
        focusMinutesTotal: 70,
      });

      const result = await service.completeFocusSession('user-1', 'focus-1', {
        actualMinutes: 25,
      });

      expect(result.reward.eligible).toBe(true);
      expect(result.reward.totalXp).toBe(60);
      expect(result.reward.coins).toBe(13);
      expect(result.leveledUp).toBe(true);
      expect(result.newLevel).toBe(2);
      expect(result.session.status).toBe(FocusSessionStatus.COMPLETED);
    });

    it('should abandon an active focus session', async () => {
      prisma.focusSession.findUnique.mockResolvedValue({
        id: 'focus-1',
        userId: 'user-1',
        plannedMinutes: 25,
        status: FocusSessionStatus.ACTIVE,
        startedAt: new Date(Date.now() - 5 * 60000),
      });
      prisma.focusSession.update.mockResolvedValue({
        id: 'focus-1',
        status: FocusSessionStatus.ABANDONED,
        actualMinutes: 5,
      });

      const result = await service.abandonFocusSession('user-1', 'focus-1');
      expect(result.status).toBe(FocusSessionStatus.ABANDONED);
    });
  });

  describe('GABA Rest Shield & Zen Pause', () => {
    it('should activate a rest shield when available and not used today', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      const now = new Date();
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        restShields: 1,
        lastRestShieldUsedAt: now,
      });

      const result = await service.activateRestShield('user-1');

      expect(result.activated).toBe(true);
      expect(result.remainingRestShields).toBe(1);
      expect(result.lastRestShieldUsedAt).toEqual(now);
      expect(result.lastActivityDate).toEqual(now);
    });

    it('should reject rest shield activation if none remain or already used today', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        restShields: 0,
      });

      await expect(service.activateRestShield('user-1')).rejects.toThrow(
        BadRequestException,
      );

      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        restShields: 2,
        lastRestShieldUsedAt: new Date(),
      });

      await expect(service.activateRestShield('user-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should award +15 XP for up to 3 zen sessions per UTC day and cap the 4th session at 0 XP', async () => {
      let currentXp = 0;
      let currentZen = 0;
      prisma.user.findUnique.mockImplementation(async () => ({
        ...mockUser,
        xp: currentXp,
        level: 1,
        zenSessionsCompleted: currentZen,
      }));
      prisma.user.update.mockImplementation(async ({ data }: any) => {
        currentXp = data.xp;
        currentZen += 1;
        return {
          ...mockUser,
          xp: currentXp,
          level: data.level,
          zenSessionsCompleted: currentZen,
        };
      });

      const r1 = await service.completeZenSession('user-1');
      const r2 = await service.completeZenSession('user-1');
      const r3 = await service.completeZenSession('user-1');
      const r4 = await service.completeZenSession('user-1');

      expect(r1.xpAwarded).toBe(15);
      expect(r1.cappedToday).toBe(false);
      expect(r2.xpAwarded).toBe(15);
      expect(r3.xpAwarded).toBe(15);
      expect(r3.zenSessionsToday).toBe(3);
      expect(r4.xpAwarded).toBe(0);
      expect(r4.cappedToday).toBe(true);
      expect(r4.zenSessionsToday).toBe(4);
      expect(r4.zenSessionsCompleted).toBe(4);
    });
  });

  describe('Achievement Skill Tree (Dopamine & Mastery)', () => {
    const rootNode = {
      id: 'node-root',
      code: 'DOP_1',
      branch: AchievementBranch.DOPAMINE,
      tier: 1,
      title: 'Primer Impulso',
      description: 'Completa 1 actividad',
      iconName: 'sparkles',
      metricKey: 'activities_completed',
      targetValue: 1,
      xpReward: 50,
      coinReward: 20,
      parentCode: null,
      positionX: 0,
      positionY: 0,
    };

    const childNode = {
      id: 'node-child',
      code: 'DOP_2',
      branch: AchievementBranch.DOPAMINE,
      tier: 2,
      title: 'Racha Imparable',
      description: 'Completa 5 actividades',
      iconName: 'flame',
      metricKey: 'activities_completed',
      targetValue: 5,
      xpReward: 100,
      coinReward: 40,
      parentCode: 'DOP_1',
      positionX: 1,
      positionY: 0,
    };

    it('should evaluate the achievement tree with real user metrics and summary counts', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.achievementNode.findMany.mockResolvedValue([childNode, rootNode]);
      prisma.userAchievement.findMany.mockResolvedValue([]);
      prisma.activityLog.count
        .mockResolvedValueOnce(6) // activities_completed
        .mockResolvedValueOnce(2); // counter_completed

      const result = await service.getAchievementTree('user-1');

      expect(result.nodes).toHaveLength(2);
      expect(result.nodes[0].id).toBe('node-root');
      expect(result.nodes[0].canClaim).toBe(true);
      expect(result.nodes[1].id).toBe('node-child');
      expect(result.nodes[1].isUnlocked).toBe(true);
      expect(result.nodes[1].parentClaimed).toBe(false);
      expect(result.nodes[1].canClaim).toBe(false);
      expect(result.summary).toEqual({
        total: 2,
        unlocked: 2,
        claimed: 0,
        claimable: 1,
      });
    });

    it('should claim an eligible achievement node and award XP and coins', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.achievementNode.findMany.mockResolvedValue([rootNode, childNode]);
      prisma.userAchievement.findMany.mockResolvedValue([]);
      prisma.activityLog.count
        .mockResolvedValueOnce(6)
        .mockResolvedValueOnce(2);
      prisma.userAchievement.create.mockResolvedValue({
        id: 'ua-1',
        userId: 'user-1',
        nodeId: 'node-root',
      });
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        xp: 130,
        coins: 70,
        level: 2,
      });

      const result = await service.claimAchievement('user-1', 'node-root');

      expect(result.xpGained).toBe(50);
      expect(result.coinsGained).toBe(20);
      expect(result.leveledUp).toBe(true);
      expect(result.claimedNode.isClaimed).toBe(true);
      expect(prisma.userAchievement.create).toHaveBeenCalledWith({
        data: { userId: 'user-1', nodeId: 'node-root' },
      });
    });

    it('should reject claiming a child node if parent node is not claimed yet', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.achievementNode.findMany.mockResolvedValue([rootNode, childNode]);
      prisma.userAchievement.findMany.mockResolvedValue([]);
      prisma.activityLog.count
        .mockResolvedValueOnce(10)
        .mockResolvedValueOnce(2);

      await expect(
        service.claimAchievement('user-1', 'node-child'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw ConflictException if achievement node was already claimed', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.achievementNode.findMany.mockResolvedValue([rootNode]);
      prisma.userAchievement.findMany.mockResolvedValue([
        { userId: 'user-1', nodeId: 'node-root' },
      ]);
      prisma.activityLog.count
        .mockResolvedValueOnce(6)
        .mockResolvedValueOnce(2);

      await expect(
        service.claimAchievement('user-1', 'node-root'),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException if achievement node does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.achievementNode.findMany.mockResolvedValue([rootNode]);
      prisma.userAchievement.findMany.mockResolvedValue([]);
      prisma.activityLog.count
        .mockResolvedValueOnce(6)
        .mockResolvedValueOnce(2);

      await expect(
        service.claimAchievement('user-1', 'non-existent-node'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
