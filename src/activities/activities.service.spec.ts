import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ActivityPriority,
  ActivityStatus,
  ActivityType,
  RecurrencePattern,
  TrackingMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActivitiesService } from './activities.service';

describe('ActivitiesService Unit Tests', () => {
  let service: ActivitiesService;
  let prisma: any;

  const mockUser = {
    id: 'user-uuid-1',
    username: 'alex_gamer',
    email: 'alex@ploty.app',
    xp: 0,
    level: 1,
    coins: 0,
    currentStreak: 0,
    longestStreak: 0,
  };

  const mockSingleActivity = {
    id: 'act-single-1',
    title: 'Deploy to Production',
    description: 'Release v1.0.0',
    type: ActivityType.SINGLE,
    recurrence: RecurrencePattern.NONE,
    recurrenceInterval: 1,
    status: 'PENDING',
    priority: ActivityPriority.HIGH,
    xpReward: 75,
    coinReward: 25,
    dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    projectId: null,
    creatorId: 'user-uuid-1',
    assigneeId: null,
    creator: mockUser,
    assignee: null,
    project: null,
    _count: { logs: 0 },
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockRecurringActivity = {
    id: 'act-recurring-1',
    title: 'Daily Code Review',
    description: 'Check open PRs',
    type: ActivityType.RECURRING,
    recurrence: RecurrencePattern.DAILY,
    recurrenceInterval: 1,
    status: 'PENDING',
    priority: ActivityPriority.MEDIUM,
    xpReward: 50,
    coinReward: 15,
    dueDate: new Date('2026-11-03T10:00:00.000Z'),
    projectId: null,
    creatorId: 'user-uuid-1',
    assigneeId: null,
    creator: mockUser,
    assignee: null,
    project: null,
    _count: { logs: 0 },
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    prisma = {
      activity: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      activityLog: {
        create: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      projectMember: {
        findUnique: jest.fn(),
      },
      gamificationItem: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      userUnlock: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        return callback(prisma);
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ActivitiesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<ActivitiesService>(ActivitiesService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  describe('createActivity', () => {
    it('should create an activity with priority-calculated rewards if omitted', async () => {
      prisma.projectMember.findUnique.mockResolvedValue({
        projectId: 'project-uuid-1',
        userId: 'user-uuid-1',
        role: 'OWNER',
      });
      prisma.activity.create.mockResolvedValue({
        ...mockSingleActivity,
        projectId: 'project-uuid-1',
      });

      const result = await service.createActivity('user-uuid-1', {
        title: 'Deploy to Production',
        priority: ActivityPriority.HIGH,
        projectId: 'project-uuid-1',
      });

      expect(prisma.activity.create).toHaveBeenCalled();
      expect(result.id).toBe('act-single-1');
      expect(result.projectId).toBe('project-uuid-1');
      expect(result.status).toBe('PENDING');
    });

    it('should create an independent quantitative COUNTER activity without projectId', async () => {
      const mockCounterActivity = {
        ...mockSingleActivity,
        id: 'act-counter-1',
        title: 'Beber agua',
        projectId: null,
        trackingMode: TrackingMode.COUNTER,
        targetValue: 8,
        currentValue: 0,
        unit: 'vasos',
        stepValue: 1,
        category: 'Salud',
      };
      prisma.activity.create.mockResolvedValue(mockCounterActivity);

      const result = await service.createActivity('user-uuid-1', {
        title: 'Beber agua',
        trackingMode: TrackingMode.COUNTER,
        targetValue: 8,
        unit: 'vasos',
        stepValue: 1,
        category: 'Salud',
      });

      expect(prisma.projectMember.findUnique).not.toHaveBeenCalled();
      expect(prisma.activity.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            projectId: null,
            trackingMode: TrackingMode.COUNTER,
            targetValue: 8,
            unit: 'vasos',
            stepValue: 1,
            category: 'Salud',
          }),
        }),
      );
      expect(result.trackingMode).toBe(TrackingMode.COUNTER);
      expect(result.targetValue).toBe(8);
    });

    it('should reject creating a COUNTER activity without a positive targetValue', async () => {
      await expect(
        service.createActivity('user-uuid-1', {
          title: 'Invalid Counter',
          trackingMode: TrackingMode.COUNTER,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should verify project membership when projectId is provided', async () => {
      prisma.projectMember.findUnique.mockResolvedValue(null);

      await expect(
        service.createActivity('user-uuid-1', {
          title: 'Project Activity',
          projectId: 'project-uuid-1',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('completeActivity (Gamification Star Endpoint)', () => {
    it('should complete a SINGLE activity, award rewards (non-critical) and set status to COMPLETED', async () => {
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      prisma.activity.findUnique.mockResolvedValue(mockSingleActivity);
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.activityLog.findFirst.mockResolvedValue(null);
      prisma.activityLog.create.mockResolvedValue({
        id: 'log-1',
        activityId: 'act-single-1',
        userId: 'user-uuid-1',
        xpEarned: 79,
        coinsEarned: 26,
        streakBonusApplied: false,
      });
      prisma.activity.update.mockResolvedValue({
        ...mockSingleActivity,
        status: 'COMPLETED',
      });
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        xp: 79,
        coins: 26,
        level: 1,
        currentStreak: 1,
        longestStreak: 1,
      });
      prisma.activityLog.count.mockResolvedValue(1);

      const result = await service.completeActivity('act-single-1', 'user-uuid-1');

      expect(result.activity.status).toBe('COMPLETED');
      // With streak = 1, multiplier = 1.05 -> round(75 * 1.05) = 79, round(25 * 1.05) = 26
      expect(result.rewards.xpEarned).toBe(79);
      expect(result.rewards.coinsEarned).toBe(26);
      expect(result.isCriticalBonus).toBe(false);
      expect(result.criticalBonusXp).toBe(0);
      expect(result.criticalBonusCoins).toBe(0);
      expect(result.reward.xpGained).toBe(79);
      expect(result.reward.coinsGained).toBe(26);
      expect(result.updatedStats.xp).toBe(79);
      expect(result.updatedStats.currentStreak).toBe(1);
      expect(result.updatedUser.xp).toBe(79);
      expect(result.updatedUser.level).toBe(1);
      expect(result.userStats.progressToNextLevelPercent).toBeDefined();
    });

    it('should apply Dopamine critical bonus when random roll triggers critical threshold', async () => {
      jest.spyOn(Math, 'random').mockReturnValue(0.05);
      prisma.activity.findUnique.mockResolvedValue(mockSingleActivity);
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.activityLog.findFirst.mockResolvedValue(null);
      // base with streak 1: xp = 79, coins = 26 -> critical bonusXp = round(79*0.3) = 24, bonusCoins = round(26*0.3) = 8
      prisma.activityLog.create.mockResolvedValue({
        id: 'log-crit',
        activityId: 'act-single-1',
        userId: 'user-uuid-1',
        xpEarned: 103,
        coinsEarned: 34,
        streakBonusApplied: false,
      });
      prisma.activity.update.mockResolvedValue({
        ...mockSingleActivity,
        status: 'COMPLETED',
      });
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        xp: 103,
        coins: 34,
        level: 2,
        currentStreak: 1,
        longestStreak: 1,
      });
      prisma.activityLog.count.mockResolvedValue(1);

      const result = await service.completeActivity('act-single-1', 'user-uuid-1');

      expect(result.isCriticalBonus).toBe(true);
      expect(result.criticalBonusXp).toBe(24);
      expect(result.criticalBonusCoins).toBe(8);
      expect(result.rewards.xpEarned).toBe(103);
      expect(result.rewards.coinsEarned).toBe(34);
      expect(prisma.activityLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            xpEarned: 103,
            coinsEarned: 34,
          }),
        }),
      );
    });

    it('should reject completing an already COMPLETED SINGLE activity', async () => {
      prisma.activity.findUnique.mockResolvedValue({
        ...mockSingleActivity,
        status: 'COMPLETED',
      });

      await expect(
        service.completeActivity('act-single-1', 'user-uuid-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reschedule RECURRING activity to next cycle while keeping status PENDING', async () => {
      prisma.activity.findUnique.mockResolvedValue(mockRecurringActivity);
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.activityLog.findFirst.mockResolvedValue(null);
      prisma.activityLog.create.mockResolvedValue({
        id: 'log-2',
        activityId: 'act-recurring-1',
        userId: 'user-uuid-1',
        xpEarned: 50,
        coinsEarned: 15,
        streakBonusApplied: false,
      });
      prisma.activity.update.mockResolvedValue({
        ...mockRecurringActivity,
        status: 'PENDING',
        dueDate: new Date('2026-11-04T10:00:00.000Z'),
      });
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        xp: 50,
        coins: 15,
      });
      prisma.activityLog.count.mockResolvedValue(1);

      const result = await service.completeActivity('act-recurring-1', 'user-uuid-1');

      expect(result.activity.status).toBe('PENDING');
      expect(prisma.activity.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'PENDING' }),
        }),
      );
    });

    it('should block IDOR when an unauthorized user tries to complete another user activity', async () => {
      prisma.activity.findUnique.mockResolvedValue(mockSingleActivity);

      await expect(
        service.completeActivity('act-single-1', 'intruder-uuid'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should enforce same-day UTC cooldown on RECURRING activities (409 Conflict)', async () => {
      prisma.activity.findUnique.mockResolvedValue(mockRecurringActivity);
      prisma.activityLog.findFirst.mockResolvedValue({
        id: 'log-today',
        activityId: 'act-recurring-1',
        userId: 'user-uuid-1',
        completedAt: new Date(), // completed today!
      });

      await expect(
        service.completeActivity('act-recurring-1', 'user-uuid-1'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('Security & Anti-cheat in updateActivity / createActivity', () => {
    it('should reject direct status change to COMPLETED via PATCH /activities/:id', async () => {
      prisma.activity.findUnique.mockResolvedValue(mockSingleActivity);

      await expect(
        service.updateActivity('act-single-1', 'user-uuid-1', {
          status: ActivityStatus.COMPLETED,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should block IDOR on updateActivity and deleteActivity for unauthorized users', async () => {
      prisma.activity.findUnique.mockResolvedValue(mockSingleActivity);

      await expect(
        service.updateActivity('act-single-1', 'intruder-uuid', {
          title: 'Hacked',
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.deleteActivity('act-single-1', 'intruder-uuid'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should clamp excessive xpReward to priority ceiling on createActivity', async () => {
      prisma.projectMember.findUnique.mockResolvedValue({
        projectId: 'project-uuid-1',
        userId: 'user-uuid-1',
        role: 'OWNER',
      });
      prisma.activity.create.mockResolvedValue({
        ...mockSingleActivity,
        projectId: 'project-uuid-1',
        priority: ActivityPriority.LOW,
        xpReward: 50,
        coinReward: 30,
      });

      await service.createActivity('user-uuid-1', {
        title: 'Low Priority Farm Attempt',
        priority: ActivityPriority.LOW,
        projectId: 'project-uuid-1',
        xpReward: 500,
        coinReward: 250,
      });

      expect(prisma.activity.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            xpReward: 50,
            coinReward: 30,
          }),
        }),
      );
    });
  });

  describe('updateCounterProgress (Quantitative Counter Activities)', () => {
    const mockCounterActivity = {
      ...mockSingleActivity,
      id: 'act-counter-1',
      title: 'Leer libro técnico',
      type: ActivityType.SINGLE,
      status: ActivityStatus.PENDING,
      trackingMode: TrackingMode.COUNTER,
      targetValue: 100,
      currentValue: 20,
      unit: 'páginas',
      stepValue: 10,
      xpReward: 50,
      coinReward: 15,
    };

    it('should update counter progress, award micro-milestone XP when crossing 25% and 50%, without completing', async () => {
      prisma.activity.findUnique.mockResolvedValue(mockCounterActivity);
      prisma.activity.update.mockResolvedValue({
        ...mockCounterActivity,
        currentValue: 55,
        status: ActivityStatus.IN_PROGRESS,
      });
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.user.update.mockResolvedValue({ ...mockUser, xp: 10, level: 1 });

      const result = await service.updateCounterProgress(
        'user-uuid-1',
        'act-counter-1',
        { delta: 35 },
      );

      expect(result.completedResult).toBeNull();
      expect(result.progress.nextValue).toBe(55);
      expect(result.progress.crossedMilestones).toEqual([25, 50]);
      expect(result.milestoneBonusXp).toBe(10);
      expect(result.activity.status).toBe(ActivityStatus.IN_PROGRESS);
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          data: expect.objectContaining({ xp: 10 }),
        }),
      );
    });

    it('should auto-complete a SINGLE COUNTER activity when reaching targetValue and include milestone + critical bonus', async () => {
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      prisma.activity.findUnique.mockResolvedValue({
        ...mockCounterActivity,
        currentValue: 70,
        status: ActivityStatus.IN_PROGRESS,
      });
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.activityLog.findFirst.mockResolvedValue(null);
      prisma.activityLog.create.mockResolvedValue({
        id: 'log-counter-1',
        activityId: 'act-counter-1',
        userId: 'user-uuid-1',
        xpEarned: 58,
        coinsEarned: 16,
        streakBonusApplied: false,
      });
      prisma.activity.update.mockResolvedValue({
        ...mockCounterActivity,
        currentValue: 100,
        status: ActivityStatus.COMPLETED,
      });
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        xp: 58,
        coins: 16,
        level: 1,
        currentStreak: 1,
        longestStreak: 1,
      });
      prisma.activityLog.count.mockResolvedValue(1);

      const result = await service.updateCounterProgress(
        'user-uuid-1',
        'act-counter-1',
        { delta: 30 },
      );

      // 70 -> 100 crosses 75% (+5 XP), plus base 50 * 1.05 = 53 => 58 XP total
      expect(result.progress.isCompleted).toBe(true);
      expect(result.milestoneBonusXp).toBe(5);
      expect(result.completedResult).not.toBeNull();
      expect(result.completedResult?.rewards.xpEarned).toBe(58);
      expect(result.activity.status).toBe(ActivityStatus.COMPLETED);
      expect(result.activity.currentValue).toBe(100);
    });

    it('should reset currentValue to 0 and keep status PENDING when a RECURRING COUNTER completes', async () => {
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      const recurringCounter = {
        ...mockRecurringActivity,
        id: 'act-rec-counter-1',
        trackingMode: TrackingMode.COUNTER,
        targetValue: 8,
        currentValue: 7,
      };
      prisma.activity.findUnique.mockResolvedValue(recurringCounter);
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.activityLog.findFirst.mockResolvedValue(null);
      prisma.activityLog.create.mockResolvedValue({
        id: 'log-rec-counter',
        activityId: 'act-rec-counter-1',
        userId: 'user-uuid-1',
        xpEarned: 53,
        coinsEarned: 16,
        streakBonusApplied: false,
      });
      prisma.activity.update.mockResolvedValue({
        ...recurringCounter,
        currentValue: 0,
        status: ActivityStatus.PENDING,
      });
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        xp: 53,
        coins: 16,
        level: 1,
        currentStreak: 1,
        longestStreak: 1,
      });
      prisma.activityLog.count.mockResolvedValue(1);

      const result = await service.updateCounterProgress(
        'user-uuid-1',
        'act-rec-counter-1',
        { delta: 1 },
      );

      expect(result.progress.isCompleted).toBe(true);
      expect(prisma.activity.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            currentValue: 0,
            status: 'PENDING',
          }),
        }),
      );
      expect(result.activity.currentValue).toBe(0);
    });

    it('should reject updateCounterProgress on a non-COUNTER activity', async () => {
      prisma.activity.findUnique.mockResolvedValue({
        ...mockSingleActivity,
        trackingMode: TrackingMode.CHECKLIST,
        targetValue: null,
      });

      await expect(
        service.updateCounterProgress('user-uuid-1', 'act-single-1', {
          delta: 1,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should block IDOR on updateCounterProgress for unauthorized user', async () => {
      prisma.activity.findUnique.mockResolvedValue(mockCounterActivity);

      await expect(
        service.updateCounterProgress('intruder-uuid', 'act-counter-1', {
          delta: 5,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
