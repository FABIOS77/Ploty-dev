import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FocusSessionStatus, TrackingMode } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  calculateFocusSessionReward,
  calculateLevel,
  canActivateRestShield,
  evaluateAchievementTree,
  evaluateDailyQuests,
  evaluateDailyWellnessLoad,
  formatUserProfile,
  isErr,
} from '../common/fp';
import { StartFocusDto } from './dto/start-focus.dto';
import { CompleteFocusDto } from './dto/complete-focus.dto';

@Injectable()
export class NeuroService {
  private static readonly DAILY_ZEN_XP_CAP = 3;
  private static readonly ZEN_XP_REWARD = 15;

  private readonly dailyZenCounts = new Map<
    string,
    { dateKey: string; count: number }
  >();

  constructor(private readonly prisma: PrismaService) {}

  private getStartOfTodayUtc(now: Date): Date {
    return new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        0,
        0,
        0,
        0,
      ),
    );
  }

  private getUtcDateKey(now: Date): string {
    const year = now.getUTCFullYear();
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const day = String(now.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private async collectUserAchievementMetrics(
    db: any,
    userId: string,
    user: {
      level: number;
      currentStreak: number;
      longestStreak: number;
      focusMinutesTotal: number;
      zenSessionsCompleted: number;
    },
  ): Promise<Record<string, number>> {
    const [activitiesCompleted, counterCompleted] = await Promise.all([
      db.activityLog.count({
        where: { userId },
      }),
      db.activityLog.count({
        where: {
          userId,
          activity: {
            trackingMode: TrackingMode.COUNTER,
          },
        },
      }),
    ]);

    return {
      activities_completed: activitiesCompleted,
      counter_completed: counterCompleted,
      streak_days: Math.max(user.currentStreak, user.longestStreak),
      focus_minutes: user.focusMinutesTotal,
      zen_sessions: user.zenSessionsCompleted,
      level_reached: user.level,
    };
  }

  /**
   * GET /neuro/status
   * Returns daily wellness load (GABA), daily quests (Noradrenaline/Dopamine), and active focus session
   */
  async getStatus(userId: string) {
    const now = new Date();
    const startOfTodayUtc = this.getStartOfTodayUtc(now);

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        restShields: true,
        lastRestShieldUsedAt: true,
        zenSessionsCompleted: true,
        focusMinutesTotal: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const [
      todayActivityCompletions,
      todayCounterCompletions,
      todayFocusAggregate,
      activeFocusSession,
    ] = await Promise.all([
      this.prisma.activityLog.count({
        where: {
          userId,
          completedAt: { gte: startOfTodayUtc },
        },
      }),
      this.prisma.activityLog.count({
        where: {
          userId,
          completedAt: { gte: startOfTodayUtc },
          activity: {
            trackingMode: TrackingMode.COUNTER,
          },
        },
      }),
      this.prisma.focusSession.aggregate({
        where: {
          userId,
          status: FocusSessionStatus.COMPLETED,
          completedAt: { gte: startOfTodayUtc },
        },
        _sum: {
          actualMinutes: true,
        },
      }),
      this.prisma.focusSession.findFirst({
        where: {
          userId,
          status: FocusSessionStatus.ACTIVE,
        },
        orderBy: { startedAt: 'desc' },
        include: {
          activity: {
            select: { id: true, title: true },
          },
        },
      }),
    ]);

    const todayFocusMinutes = todayFocusAggregate._sum.actualMinutes ?? 0;
    const wellnessLoad = evaluateDailyWellnessLoad(
      todayActivityCompletions,
      todayFocusMinutes,
    );
    const dailyQuests = evaluateDailyQuests(
      todayActivityCompletions,
      todayFocusMinutes,
      todayCounterCompletions,
      now,
    );

    return {
      wellness: {
        ...wellnessLoad,
        restShields: user.restShields,
        lastRestShieldUsedAt: user.lastRestShieldUsedAt,
        zenSessionsCompleted: user.zenSessionsCompleted,
        focusMinutesTotal: user.focusMinutesTotal,
      },
      dailyQuests,
      activeFocusSession: activeFocusSession ?? null,
    };
  }

  /**
   * POST /neuro/focus/start
   * Starts a deep-focus session (Noradrenaline), abandoning any previously active session
   */
  async startFocusSession(userId: string, dto: StartFocusDto) {
    if (dto.activityId) {
      const activity = await this.prisma.activity.findUnique({
        where: { id: dto.activityId },
        include: {
          project: {
            include: { members: true },
          },
        },
      });

      if (!activity) {
        throw new NotFoundException(`Activity '${dto.activityId}' not found`);
      }

      const isCreator = activity.creatorId === userId;
      const isAssignee = activity.assigneeId === userId;
      const isProjectMember = Boolean(
        activity.project?.members?.some((m) => m.userId === userId),
      );

      if (!isCreator && !isAssignee && !isProjectMember) {
        throw new ForbiddenException('Access denied to this activity');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();

      await tx.focusSession.updateMany({
        where: {
          userId,
          status: FocusSessionStatus.ACTIVE,
        },
        data: {
          status: FocusSessionStatus.ABANDONED,
          completedAt: now,
        },
      });

      return tx.focusSession.create({
        data: {
          userId,
          activityId: dto.activityId ?? null,
          plannedMinutes: dto.plannedMinutes,
          actualMinutes: 0,
          status: FocusSessionStatus.ACTIVE,
          bonusXp: 0,
          startedAt: now,
        },
        include: {
          activity: {
            select: { id: true, title: true },
          },
        },
      });
    });
  }

  /**
   * POST /neuro/focus/:id/complete
   * Completes an active focus session, awarding XP, coins and total focus minutes atomically
   */
  async completeFocusSession(
    userId: string,
    sessionId: string,
    dto: CompleteFocusDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.focusSession.findUnique({
        where: { id: sessionId },
      });

      if (!session) {
        throw new NotFoundException(`Focus session '${sessionId}' not found`);
      }

      if (session.userId !== userId) {
        throw new ForbiddenException('Access denied to this focus session');
      }

      if (session.status !== FocusSessionStatus.ACTIVE) {
        throw new BadRequestException('Esta sesión de enfoque ya no está activa');
      }

      const now = new Date();
      const actualMinutes =
        dto.actualMinutes !== undefined
          ? dto.actualMinutes
          : Math.max(
              1,
              Math.round(
                (now.getTime() - new Date(session.startedAt).getTime()) / 60000,
              ),
            );

      const reward = calculateFocusSessionReward(
        session.plannedMinutes,
        actualMinutes,
        true,
      );

      const updatedSession = await tx.focusSession.update({
        where: { id: session.id },
        data: {
          status: FocusSessionStatus.COMPLETED,
          actualMinutes,
          bonusXp: reward.focusBonusXp,
          completedAt: now,
        },
        include: {
          activity: {
            select: { id: true, title: true },
          },
        },
      });

      const user = await tx.user.findUnique({
        where: { id: userId },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      const newXp = user.xp + reward.totalXp;
      const newCoins = user.coins + reward.coins;
      const newLevel = calculateLevel(newXp);
      const leveledUp = newLevel > user.level;

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          focusMinutesTotal: user.focusMinutesTotal + actualMinutes,
          xp: newXp,
          coins: newCoins,
          level: newLevel,
        },
        include: {
          equippedTheme: true,
          equippedMedal: true,
          equippedFrame: true,
          equippedTitle: true,
        },
      });

      return {
        session: updatedSession,
        reward,
        leveledUp,
        newLevel,
        updatedUser: formatUserProfile(updatedUser),
      };
    });
  }

  /**
   * POST /neuro/focus/:id/abandon
   * Marks an active focus session as ABANDONED
   */
  async abandonFocusSession(userId: string, sessionId: string) {
    const session = await this.prisma.focusSession.findUnique({
      where: { id: sessionId },
    });

    if (!session) {
      throw new NotFoundException(`Focus session '${sessionId}' not found`);
    }

    if (session.userId !== userId) {
      throw new ForbiddenException('Access denied to this focus session');
    }

    if (session.status !== FocusSessionStatus.ACTIVE) {
      throw new BadRequestException('Esta sesión de enfoque ya no está activa');
    }

    const now = new Date();
    const actualMinutes = Math.max(
      0,
      Math.round(
        (now.getTime() - new Date(session.startedAt).getTime()) / 60000,
      ),
    );

    return this.prisma.focusSession.update({
      where: { id: session.id },
      data: {
        status: FocusSessionStatus.ABANDONED,
        completedAt: now,
        actualMinutes,
      },
      include: {
        activity: {
          select: { id: true, title: true },
        },
      },
    });
  }

  /**
   * POST /neuro/gaba/rest-shield
   * Activates a GABA Rest Shield to protect the user's streak today without penalty
   */
  async activateRestShield(userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      const now = new Date();
      const validation = canActivateRestShield(
        user.restShields,
        user.lastRestShieldUsedAt,
        now,
      );

      if (isErr(validation)) {
        throw new BadRequestException(validation.error);
      }

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          restShields: { decrement: 1 },
          lastRestShieldUsedAt: now,
        },
      });

      return {
        activated: true,
        remainingRestShields: updatedUser.restShields,
        lastRestShieldUsedAt: updatedUser.lastRestShieldUsedAt,
        lastActivityDate: updatedUser.lastRestShieldUsedAt,
      };
    });
  }

  /**
   * POST /neuro/gaba/zen-complete
   * Completes a calm Zen breathing session (+15 XP up to 3 times per UTC day, anti-farming cap)
   */
  async completeZenSession(userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      const now = new Date();
      const dateKey = this.getUtcDateKey(now);
      const existing = this.dailyZenCounts.get(userId);
      const todayCount =
        existing && existing.dateKey === dateKey ? existing.count : 0;

      const canAwardXp = todayCount < NeuroService.DAILY_ZEN_XP_CAP;
      const xpAwarded = canAwardXp ? NeuroService.ZEN_XP_REWARD : 0;
      const newXp = user.xp + xpAwarded;
      const newLevel = calculateLevel(newXp);
      const leveledUp = newLevel > user.level;

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          zenSessionsCompleted: { increment: 1 },
          xp: newXp,
          level: newLevel,
        },
        include: {
          equippedTheme: true,
          equippedMedal: true,
          equippedFrame: true,
          equippedTitle: true,
        },
      });

      const nextTodayCount = todayCount + 1;
      this.dailyZenCounts.set(userId, { dateKey, count: nextTodayCount });

      return {
        xpAwarded,
        cappedToday: !canAwardXp,
        zenSessionsToday: nextTodayCount,
        zenSessionsCompleted: updatedUser.zenSessionsCompleted,
        leveledUp,
        updatedUser: formatUserProfile(updatedUser),
      };
    });
  }

  /**
   * GET /neuro/achievements/tree
   * Evaluates the entire achievement skill tree against the user's real metrics
   */
  async getAchievementTree(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        level: true,
        currentStreak: true,
        longestStreak: true,
        focusMinutesTotal: true,
        zenSessionsCompleted: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const [nodes, userAchievements, metrics] = await Promise.all([
      this.prisma.achievementNode.findMany(),
      this.prisma.userAchievement.findMany({
        where: { userId },
      }),
      this.collectUserAchievementMetrics(this.prisma, userId, user),
    ]);

    const claimedNodeIds = new Set(userAchievements.map((ua) => ua.nodeId));
    const evaluatedNodes = evaluateAchievementTree(
      nodes,
      metrics,
      claimedNodeIds,
    );

    const summary = {
      total: evaluatedNodes.length,
      unlocked: evaluatedNodes.filter((n) => n.isUnlocked).length,
      claimed: evaluatedNodes.filter((n) => n.isClaimed).length,
      claimable: evaluatedNodes.filter((n) => n.canClaim).length,
    };

    return {
      nodes: evaluatedNodes,
      metrics,
      summary,
    };
  }

  /**
   * POST /neuro/achievements/:nodeId/claim
   * Atomically claims an unlocked achievement node whose parent has been claimed
   */
  async claimAchievement(userId: string, nodeId: string) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      const [nodes, userAchievements, metrics] = await Promise.all([
        tx.achievementNode.findMany(),
        tx.userAchievement.findMany({
          where: { userId },
        }),
        this.collectUserAchievementMetrics(tx, userId, user),
      ]);

      const claimedNodeIds = new Set(userAchievements.map((ua) => ua.nodeId));
      const evaluatedNodes = evaluateAchievementTree(
        nodes,
        metrics,
        claimedNodeIds,
      );

      const targetNode = evaluatedNodes.find((n) => n.id === nodeId);
      if (!targetNode) {
        throw new NotFoundException(`Achievement node '${nodeId}' not found`);
      }

      if (targetNode.isClaimed) {
        throw new ConflictException('Achievement already claimed');
      }

      if (!targetNode.canClaim) {
        if (!targetNode.isUnlocked) {
          throw new BadRequestException(
            'Aún no cumples el requisito para desbloquear este logro',
          );
        }
        throw new BadRequestException(
          'Debes reclamar el nodo padre antes de reclamar este logro',
        );
      }

      await tx.userAchievement.create({
        data: {
          userId,
          nodeId,
        },
      });

      const newXp = user.xp + targetNode.xpReward;
      const newCoins = user.coins + targetNode.coinReward;
      const newLevel = calculateLevel(newXp);
      const leveledUp = newLevel > user.level;

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          xp: newXp,
          coins: newCoins,
          level: newLevel,
        },
        include: {
          equippedTheme: true,
          equippedMedal: true,
          equippedFrame: true,
          equippedTitle: true,
        },
      });

      return {
        claimedNode: {
          ...targetNode,
          isClaimed: true,
          canClaim: false,
        },
        xpGained: targetNode.xpReward,
        coinsGained: targetNode.coinReward,
        leveledUp,
        updatedUser: formatUserProfile(updatedUser),
      };
    });
  }
}
