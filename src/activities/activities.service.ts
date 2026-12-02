import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActivityPriority,
  ActivityStatus,
  ActivityType,
  RecurrencePattern,
  TrackingMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateActivityDto } from './dto/create-activity.dto';
import { FilterActivitiesDto } from './dto/filter-activities.dto';
import { UpdateActivityDto } from './dto/update-activity.dto';
import { UpdateProgressDto } from './dto/update-progress.dto';
import {
  calculateLevel,
  calculateNextDueDate,
  computeCompletionRewards,
  evaluateActivityStatus,
  evaluateAutoUnlocks,
  evaluateCounterProgress,
  evaluateStreak,
  formatUserProfile,
  map,
  pipe,
  resolveSafeActivityRewards,
  rollCriticalBonus,
  toUtcDayString,
} from '../common/fp';

@Injectable()
export class ActivitiesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Strict IDOR protection helper:
   * Authenticated user must be creator, assignee, or active member of activity.projectId.
   */
  private assertActivityAccess(
    activity: {
      creatorId: string;
      assigneeId?: string | null;
      project?: { members: { userId: string }[] } | null;
    },
    userId: string,
  ): void {
    const isCreator = activity.creatorId === userId;
    const isAssignee = activity.assigneeId === userId;
    const isProjectMember = Boolean(
      activity.project?.members?.some((m) => m.userId === userId),
    );

    if (!isCreator && !isAssignee && !isProjectMember) {
      throw new ForbiddenException('Access denied to this activity');
    }
  }

  /**
   * Create a single or recurring activity (project-bound or independent quantitative/checklist)
   */
  async createActivity(userId: string, dto: CreateActivityDto) {
    if (dto.projectId) {
      const membership = await this.prisma.projectMember.findUnique({
        where: {
          projectId_userId: {
            projectId: dto.projectId,
            userId,
          },
        },
      });

      if (!membership) {
        throw new ForbiddenException(
          'You must be a member of the project to add activities to it',
        );
      }

      if (dto.assigneeId) {
        const assigneeMembership = await this.prisma.projectMember.findUnique({
          where: {
            projectId_userId: {
              projectId: dto.projectId,
              userId: dto.assigneeId,
            },
          },
        });

        if (!assigneeMembership) {
          throw new BadRequestException(
            'Assigned user must be a member of the project',
          );
        }
      }
    } else if (dto.assigneeId && dto.assigneeId !== userId) {
      throw new BadRequestException(
        'Las actividades independientes solo pueden asignarse a ti mismo',
      );
    }

    const effectiveTrackingMode = dto.trackingMode ?? TrackingMode.CHECKLIST;
    if (
      effectiveTrackingMode === TrackingMode.COUNTER &&
      (dto.targetValue == null || dto.targetValue < 1)
    ) {
      throw new BadRequestException(
        'Debes indicar un targetValue mayor o igual a 1 cuando trackingMode es COUNTER',
      );
    }

    // Anti-cheat pure calculation & clamping of XP and Coin rewards per priority ceiling
    const effectivePriority = dto.priority || ActivityPriority.MEDIUM;
    const { xpReward, coinReward } = resolveSafeActivityRewards(
      effectivePriority,
      dto.xpReward,
      dto.coinReward,
    );

    const activity = await this.prisma.activity.create({
      data: {
        title: dto.title,
        description: dto.description,
        type: dto.type || ActivityType.SINGLE,
        recurrence: dto.recurrence || RecurrencePattern.NONE,
        recurrenceInterval: dto.recurrenceInterval || 1,
        priority: dto.priority || ActivityPriority.MEDIUM,
        xpReward,
        coinReward,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        trackingMode: effectiveTrackingMode,
        targetValue:
          effectiveTrackingMode === TrackingMode.COUNTER
            ? dto.targetValue
            : (dto.targetValue ?? null),
        currentValue: 0,
        unit: dto.unit ?? null,
        stepValue: dto.stepValue ?? 1,
        category: dto.category ?? null,
        projectId: dto.projectId || null,
        creatorId: userId,
        assigneeId: dto.assigneeId || null,
      },
      include: {
        creator: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        assignee: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        project: {
          select: { id: true, name: true, colorHex: true, icon: true },
        },
        _count: {
          select: { logs: true },
        },
      },
    });

    const evaluatedStatus = evaluateActivityStatus(activity, new Date());
    return {
      ...activity,
      status: evaluatedStatus,
    };
  }

  /**
   * List activities with pure status evaluation and filtering
   */
  async listActivities(userId: string, filterDto: FilterActivitiesDto) {
    if (filterDto.projectId) {
      const membership = await this.prisma.projectMember.findUnique({
        where: {
          projectId_userId: {
            projectId: filterDto.projectId,
            userId,
          },
        },
      });
      if (!membership) {
        throw new ForbiddenException(
          'You do not have access to activities for this project',
        );
      }
    }

    const whereClause: any = {
      ...(filterDto.projectId
        ? { projectId: filterDto.projectId }
        : {
            OR: [
              { creatorId: userId },
              { assigneeId: userId },
              {
                project: {
                  members: {
                    some: { userId },
                  },
                },
              },
            ],
          }),
    };

    if (filterDto.assignedToMe) {
      whereClause.assigneeId = userId;
    }
    if (filterDto.status) {
      whereClause.status = filterDto.status;
    }
    if (filterDto.type) {
      whereClause.type = filterDto.type;
    }
    if (filterDto.priority) {
      whereClause.priority = filterDto.priority;
    }

    const activities = await this.prisma.activity.findMany({
      where: whereClause,
      include: {
        creator: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        assignee: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        project: {
          select: { id: true, name: true, colorHex: true, icon: true },
        },
        _count: {
          select: { logs: true },
        },
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    });

    const now = new Date();
    return pipe(
      activities,
      map((activity) => ({
        ...activity,
        status: evaluateActivityStatus(activity, now),
        executionCount: activity._count.logs,
      })),
    );
  }

  /**
   * Get single activity detail along with chronological logs
   */
  async getActivityById(activityId: string, userId: string) {
    const activity = await this.prisma.activity.findUnique({
      where: { id: activityId },
      include: {
        creator: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        assignee: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        project: {
          include: {
            members: true,
          },
        },
        logs: {
          include: {
            user: {
              select: { id: true, username: true, avatarUrl: true },
            },
          },
          orderBy: {
            completedAt: 'desc',
          },
        },
        _count: {
          select: { logs: true },
        },
      },
    });

    if (!activity) {
      throw new NotFoundException(`Activity '${activityId}' not found`);
    }

    // Strict IDOR access check
    this.assertActivityAccess(activity, userId);

    const evaluatedStatus = evaluateActivityStatus(activity, new Date());
    return {
      ...activity,
      status: evaluatedStatus,
      executionCount: activity._count.logs,
    };
  }

  /**
   * Update an activity
   */
  async updateActivity(
    activityId: string,
    userId: string,
    dto: UpdateActivityDto,
  ) {
    const activity = await this.prisma.activity.findUnique({
      where: { id: activityId },
      include: {
        project: {
          include: { members: true },
        },
      },
    });

    if (!activity) {
      throw new NotFoundException(`Activity '${activityId}' not found`);
    }

    // Strict IDOR access check
    this.assertActivityAccess(activity, userId);

    // Block direct status bypass to COMPLETED
    if (dto.status === ActivityStatus.COMPLETED) {
      throw new BadRequestException(
        'Usa el endpoint /activities/:id/complete para completar actividades',
      );
    }

    // Clamp rewards safely if priority or reward values are updated
    let safeXpReward = dto.xpReward;
    let safeCoinReward = dto.coinReward;
    if (
      dto.xpReward !== undefined ||
      dto.coinReward !== undefined ||
      dto.priority !== undefined
    ) {
      const targetPriority = dto.priority || activity.priority;
      const clamped = resolveSafeActivityRewards(
        targetPriority,
        dto.xpReward !== undefined ? dto.xpReward : activity.xpReward,
        dto.coinReward !== undefined ? dto.coinReward : activity.coinReward,
      );
      safeXpReward = clamped.xpReward;
      safeCoinReward = clamped.coinReward;
    }

    const effectiveTrackingMode = dto.trackingMode ?? activity.trackingMode;
    const effectiveTargetValue =
      dto.targetValue !== undefined ? dto.targetValue : activity.targetValue;
    if (
      effectiveTrackingMode === TrackingMode.COUNTER &&
      (effectiveTargetValue == null || effectiveTargetValue < 1)
    ) {
      throw new BadRequestException(
        'Debes indicar un targetValue mayor o igual a 1 cuando trackingMode es COUNTER',
      );
    }

    const updated = await this.prisma.activity.update({
      where: { id: activityId },
      data: {
        title: dto.title,
        description: dto.description,
        type: dto.type,
        recurrence: dto.recurrence,
        recurrenceInterval: dto.recurrenceInterval,
        status: dto.status,
        priority: dto.priority,
        xpReward: safeXpReward,
        coinReward: safeCoinReward,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        assigneeId: dto.assigneeId,
        trackingMode: dto.trackingMode,
        targetValue: dto.targetValue,
        unit: dto.unit,
        stepValue: dto.stepValue,
        category: dto.category,
      },
      include: {
        creator: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        assignee: {
          select: { id: true, username: true, email: true, avatarUrl: true },
        },
        project: {
          select: { id: true, name: true, colorHex: true, icon: true },
        },
        _count: {
          select: { logs: true },
        },
      },
    });

    return {
      ...updated,
      status: evaluateActivityStatus(updated, new Date()),
    };
  }

  /**
   * Delete an activity
   */
  async deleteActivity(activityId: string, userId: string) {
    const activity = await this.prisma.activity.findUnique({
      where: { id: activityId },
      include: {
        project: {
          include: { members: true },
        },
      },
    });

    if (!activity) {
      throw new NotFoundException(`Activity '${activityId}' not found`);
    }

    // Strict IDOR access check
    this.assertActivityAccess(activity, userId);

    await this.prisma.activity.delete({
      where: { id: activityId },
    });

    return {
      message: 'Activity deleted successfully',
      deletedActivityId: activityId,
    };
  }

  /**
   * Shared transactional completion flow (used by both completeActivity and updateCounterProgress)
   */
  private async executeCompletionInTransaction(
    tx: any,
    activity: any,
    userId: string,
    options?: { milestoneBonusXp?: number; isCounter?: boolean },
  ) {
    if (activity.type === 'SINGLE' && activity.status === 'COMPLETED') {
      throw new BadRequestException('Esta actividad única ya fue completada');
    }

    const now = new Date();

    // Anti-farming cooldown for RECURRING activities: prevent multiple completions on the same UTC cycle day
    if (activity.type === 'RECURRING') {
      const lastSameActivityLog = await tx.activityLog.findFirst({
        where: {
          activityId: activity.id,
          userId,
        },
        orderBy: { completedAt: 'desc' },
      });

      if (
        lastSameActivityLog &&
        toUtcDayString(new Date(lastSameActivityLog.completedAt)) ===
          toUtcDayString(now)
      ) {
        throw new ConflictException(
          'Esta actividad recurrente ya fue completada en el ciclo actual',
        );
      }
    }

    const user = await tx.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // 2. Fetch last completed log for streak calculation (also respecting GABA Rest Shield)
    const lastLog = await tx.activityLog.findFirst({
      where: { userId },
      orderBy: { completedAt: 'desc' },
    });

    const lastLogDate = lastLog ? lastLog.completedAt : null;
    const lastRestShieldDate = user.lastRestShieldUsedAt ?? null;
    const effectiveLastActivityDate =
      lastRestShieldDate && (!lastLogDate || lastRestShieldDate > lastLogDate)
        ? lastRestShieldDate
        : lastLogDate;

    // 3. Pure streak calculation
    const streakResult = evaluateStreak(
      user.currentStreak,
      user.longestStreak,
      effectiveLastActivityDate,
      now,
    );

    // 4. Pure completion rewards calculation with streak multiplier + Dopamine variable critical bonus
    const rewardsResult = computeCompletionRewards(
      activity.xpReward,
      activity.coinReward,
      streakResult.newStreak,
    );

    const critical = rollCriticalBonus(
      rewardsResult.xpEarned,
      rewardsResult.coinsEarned,
      Math.random(),
    );

    const milestoneBonusXp = options?.milestoneBonusXp ?? 0;
    const totalXpEarned =
      rewardsResult.xpEarned + critical.bonusXp + milestoneBonusXp;
    const totalCoinsEarned = rewardsResult.coinsEarned + critical.bonusCoins;

    // 5. Create immutable ActivityLog
    const log = await tx.activityLog.create({
      data: {
        activityId: activity.id,
        userId: user.id,
        completedAt: now,
        xpEarned: totalXpEarned,
        coinsEarned: totalCoinsEarned,
        streakBonusApplied: rewardsResult.streakBonusApplied,
      },
    });

    // 6. Update Activity state according to SINGLE or RECURRING (and counter reset/cap if COUNTER)
    const isCounter = Boolean(options?.isCounter);
    let updatedActivity: any;
    if (activity.type === 'SINGLE') {
      updatedActivity = await tx.activity.update({
        where: { id: activity.id },
        data: {
          status: 'COMPLETED',
          ...(isCounter && activity.targetValue != null
            ? { currentValue: activity.targetValue }
            : {}),
        },
      });
    } else {
      // RECURRING: calculate next cycle due date, keep status PENDING (and reset counter to 0)
      const nextDueDate = calculateNextDueDate(
        activity.dueDate || now,
        activity.recurrence,
        activity.recurrenceInterval,
      );

      updatedActivity = await tx.activity.update({
        where: { id: activity.id },
        data: {
          dueDate: nextDueDate,
          status: 'PENDING',
          ...(isCounter ? { currentValue: 0 } : {}),
        },
      });
    }

    // 7. Update User stats
    const newXp = user.xp + totalXpEarned;
    const newCoins = user.coins + totalCoinsEarned;
    const previousLevel = user.level;
    const newLevel = calculateLevel(newXp);
    const levelUp = newLevel > previousLevel;

    const updatedUser = await tx.user.update({
      where: { id: user.id },
      data: {
        xp: newXp,
        coins: newCoins,
        level: newLevel,
        currentStreak: streakResult.newStreak,
        longestStreak: streakResult.newLongestStreak,
      },
      include: {
        equippedTheme: true,
        equippedMedal: true,
        equippedFrame: true,
        equippedTitle: true,
      },
    });

    // 8. Evaluate and award auto-unlocked medals
    const totalCompletedActivities = await tx.activityLog.count({
      where: { userId: user.id },
    });

    const teamActivitiesCompleted = await tx.activityLog.count({
      where: {
        userId: user.id,
        activity: {
          projectId: { not: null },
        },
      },
    });

    const catalog = await tx.gamificationItem.findMany();
    const currentUnlocks = await tx.userUnlock.findMany({
      where: { userId: user.id },
    });
    const currentUnlockedIds = currentUnlocks.map((u: any) => u.itemId);

    const newlyUnlocked = evaluateAutoUnlocks(
      {
        level: newLevel,
        currentStreak: streakResult.newStreak,
        totalCompletedActivities,
        teamActivitiesCompleted,
      },
      catalog,
      currentUnlockedIds,
    );

    for (const item of newlyUnlocked) {
      await tx.userUnlock.create({
        data: {
          userId: user.id,
          itemId: item.id,
        },
      });
    }

    const formattedUser = formatUserProfile(updatedUser);

    const rewardPayload = {
      xpEarned: totalXpEarned,
      coinsEarned: totalCoinsEarned,
      xpGained: totalXpEarned,
      coinsGained: totalCoinsEarned,
      streakBonusApplied: rewardsResult.streakBonusApplied,
      streakBonusMultiplier: rewardsResult.streakBonusMultiplier,
      isCriticalBonus: critical.isCritical,
      criticalBonusXp: critical.bonusXp,
      criticalBonusCoins: critical.bonusCoins,
      milestoneBonusXp,
      newLevel,
      previousLevel,
      leveledUp: levelUp,
      newTotalXp: updatedUser.xp,
      newCoins: updatedUser.coins,
      streakDays: streakResult.newStreak,
      currentStreak: streakResult.newStreak,
    };

    return {
      activity: updatedActivity,
      log,
      rewards: rewardPayload,
      reward: rewardPayload,
      isCriticalBonus: critical.isCritical,
      criticalBonusXp: critical.bonusXp,
      criticalBonusCoins: critical.bonusCoins,
      levelUp,
      leveledUp: levelUp,
      previousLevel,
      newLevel,
      newlyUnlockedItems: newlyUnlocked,
      updatedUser: formattedUser,
      userStats: formattedUser.stats,
      updatedStats: {
        ...formattedUser.stats,
      },
    };
  }

  /**
   * Update quantitative counter progress with micro-milestones and atomic completion
   */
  async updateCounterProgress(
    userId: string,
    activityId: string,
    dto: UpdateProgressDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const activity = await tx.activity.findUnique({
        where: { id: activityId },
        include: {
          project: {
            include: { members: true },
          },
        },
      });

      if (!activity) {
        throw new NotFoundException(`Activity '${activityId}' not found`);
      }

      this.assertActivityAccess(activity, userId);

      if (
        activity.trackingMode !== TrackingMode.COUNTER ||
        activity.targetValue == null ||
        activity.targetValue <= 0
      ) {
        throw new BadRequestException(
          'Esta actividad no está configurada en modo contador (COUNTER)',
        );
      }

      if (
        activity.type === ActivityType.SINGLE &&
        activity.status === ActivityStatus.COMPLETED
      ) {
        throw new BadRequestException('Esta actividad única ya fue completada');
      }

      const progress = evaluateCounterProgress(
        activity.currentValue,
        dto.delta,
        activity.targetValue,
      );

      if (!progress.isCompleted) {
        const nextStatus =
          activity.status === ActivityStatus.PENDING ||
          activity.status === ActivityStatus.IN_PROGRESS
            ? progress.nextValue > 0
              ? ActivityStatus.IN_PROGRESS
              : ActivityStatus.PENDING
            : activity.status;

        const updatedActivity = await tx.activity.update({
          where: { id: activity.id },
          data: {
            currentValue: progress.nextValue,
            status: nextStatus,
          },
        });

        if (progress.milestoneBonusXp > 0) {
          const user = await tx.user.findUnique({
            where: { id: userId },
          });

          if (!user) {
            throw new NotFoundException('User not found');
          }

          const newXp = user.xp + progress.milestoneBonusXp;
          const newLevel = calculateLevel(newXp);

          await tx.user.update({
            where: { id: userId },
            data: {
              xp: newXp,
              level: newLevel,
            },
          });
        }

        return {
          activity: updatedActivity,
          progress,
          milestoneBonusXp: progress.milestoneBonusXp,
          completedResult: null,
        };
      }

      const completedResult = await this.executeCompletionInTransaction(
        tx,
        activity,
        userId,
        {
          milestoneBonusXp: progress.milestoneBonusXp,
          isCounter: true,
        },
      );

      return {
        activity: completedResult.activity,
        progress,
        milestoneBonusXp: progress.milestoneBonusXp,
        completedResult,
      };
    });
  }

  /**
   * Star Endpoint: Complete an activity with atomic gamification calculation
   */
  async completeActivity(activityId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const activity = await tx.activity.findUnique({
        where: { id: activityId },
        include: {
          project: {
            include: { members: true },
          },
        },
      });

      if (!activity) {
        throw new NotFoundException(`Activity '${activityId}' not found`);
      }

      // Strict IDOR check: must be creator, assignee, or active project member
      this.assertActivityAccess(activity, userId);

      return this.executeCompletionInTransaction(tx, activity, userId, {
        isCounter: activity.trackingMode === TrackingMode.COUNTER,
      });
    });
  }
}
