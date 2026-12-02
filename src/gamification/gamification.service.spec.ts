import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { RewardType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { GamificationService } from './gamification.service';

describe('GamificationService Unit Tests', () => {
  let service: GamificationService;
  let prisma: any;

  const mockTheme = {
    id: 'theme-cyberpunk',
    code: 'THEME_CYBERPUNK_NEON',
    name: 'Cyberpunk Neon',
    type: RewardType.THEME,
    unlockLevel: 2,
    costCoins: 100,
    metadata: {},
  };

  const mockUser = {
    id: 'user-1',
    username: 'gamer_one',
    email: 'gamer@ploty.app',
    level: 3,
    coins: 200,
    xp: 800,
    currentStreak: 4,
    longestStreak: 5,
    equippedThemeId: null,
    equippedMedalId: null,
    unlockedItems: [],
  };

  beforeEach(async () => {
    prisma = {
      gamificationItem: {
        upsert: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      userUnlock: {
        create: jest.fn(),
      },
      projectMember: {
        findUnique: jest.fn(),
      },
      activityLog: {
        groupBy: jest.fn(),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        return callback(prisma);
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GamificationService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<GamificationService>(GamificationService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('seedInitialCatalog', () => {
    it('should upsert at least 10 items into GamificationItem catalog', async () => {
      prisma.gamificationItem.upsert.mockResolvedValue({});
      await service.seedInitialCatalog();
      expect(prisma.gamificationItem.upsert.mock.calls.length).toBeGreaterThanOrEqual(10);
    });
  });

  describe('getCatalog', () => {
    it('should return catalog enriched with isUnlocked, isEquipped and canAfford', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.gamificationItem.findMany.mockResolvedValue([mockTheme]);

      const catalog = await service.getCatalog('user-1');

      expect(catalog).toHaveLength(1);
      expect(catalog[0].isUnlocked).toBe(false);
      expect(catalog[0].isEquipped).toBe(false);
      expect(catalog[0].canAfford).toBe(true); // User level 3 >= 2, coins 200 >= 100
    });
  });

  describe('buyItem', () => {
    it('should buy item, deduct coins atomically and create UserUnlock entry', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.gamificationItem.findUnique.mockResolvedValue(mockTheme);
      prisma.user.updateMany.mockResolvedValue({ count: 1 });
      prisma.userUnlock.create.mockResolvedValue({
        id: 'unlock-1',
        userId: 'user-1',
        itemId: 'theme-cyberpunk',
        item: mockTheme,
      });

      const result = await service.buyItem('theme-cyberpunk', 'user-1');

      expect(result.message).toBe('Item purchased successfully');
      expect(result.remainingCoins).toBe(100);
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'user-1', coins: { gte: 100 } },
        data: { coins: { decrement: 100 } },
      });
      expect(prisma.userUnlock.create).toHaveBeenCalled();
    });

    it('should block double-spend race condition when atomic updateMany returns count 0', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.gamificationItem.findUnique.mockResolvedValue(mockTheme);
      prisma.user.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.buyItem('theme-cyberpunk', 'user-1'),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.userUnlock.create).not.toHaveBeenCalled();
    });

    it('should reject purchase if coins are insufficient', async () => {
      const poorUser = { ...mockUser, coins: 50 };
      prisma.user.findUnique.mockResolvedValue(poorUser);
      prisma.gamificationItem.findUnique.mockResolvedValue(mockTheme);

      await expect(
        service.buyItem('theme-cyberpunk', 'user-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject purchase if user level is lower than unlockLevel', async () => {
      const lowLevelUser = { ...mockUser, level: 1, coins: 500 };
      prisma.user.findUnique.mockResolvedValue(lowLevelUser);
      prisma.gamificationItem.findUnique.mockResolvedValue(mockTheme);

      await expect(
        service.buyItem('theme-cyberpunk', 'user-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject purchase if item is already unlocked', async () => {
      const userWithItem = {
        ...mockUser,
        unlockedItems: [{ itemId: 'theme-cyberpunk' }],
      };
      prisma.user.findUnique.mockResolvedValue(userWithItem);
      prisma.gamificationItem.findUnique.mockResolvedValue(mockTheme);

      await expect(
        service.buyItem('theme-cyberpunk', 'user-1'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('equipItem', () => {
    it('should equip theme when unlocked by user and type matches slot', async () => {
      const userWithItem = {
        ...mockUser,
        unlockedItems: [{ itemId: 'theme-cyberpunk' }],
      };
      prisma.user.findUnique.mockResolvedValue(userWithItem);
      prisma.gamificationItem.findUnique.mockResolvedValue(mockTheme);
      prisma.user.update.mockResolvedValue({
        ...userWithItem,
        equippedThemeId: 'theme-cyberpunk',
        equippedTheme: mockTheme,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.equipItem('user-1', {
        themeId: 'theme-cyberpunk',
      });

      expect(result.message).toBe('Equipped items updated successfully');
      expect(prisma.user.update).toHaveBeenCalled();
    });

    it('should equip unlocked frame and title persistently', async () => {
      const mockFrame = {
        id: 'frame-1',
        code: 'FRAME_PLASMA_RING',
        name: 'Anillo de Plasma',
        type: RewardType.AVATAR_FRAME,
      };
      const mockTitle = {
        id: 'title-1',
        code: 'TITLE_ARCHITECT',
        name: 'Arquitecto del Tiempo',
        type: RewardType.TITLE,
      };
      const userWithCosmetics = {
        ...mockUser,
        unlockedItems: [{ itemId: 'frame-1' }, { itemId: 'title-1' }],
      };
      prisma.user.findUnique.mockResolvedValue(userWithCosmetics);
      prisma.gamificationItem.findUnique
        .mockResolvedValueOnce(mockFrame)
        .mockResolvedValueOnce(mockTitle);
      prisma.user.update.mockResolvedValue({
        ...userWithCosmetics,
        equippedFrameId: 'frame-1',
        equippedTitleId: 'title-1',
        equippedFrame: mockFrame,
        equippedTitle: mockTitle,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.equipItem('user-1', {
        frameId: 'frame-1',
        titleId: 'title-1',
      });

      expect(result.user.equippedFrameId).toBe('frame-1');
      expect(result.user.equippedTitleId).toBe('title-1');
    });

    it('should reject equipping item when item type does not match target slot', async () => {
      const userWithItem = {
        ...mockUser,
        unlockedItems: [{ itemId: 'theme-cyberpunk' }],
      };
      prisma.user.findUnique.mockResolvedValue(userWithItem);
      prisma.gamificationItem.findUnique.mockResolvedValue(mockTheme); // type THEME

      await expect(
        service.equipItem('user-1', { medalId: 'theme-cyberpunk' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject equipping item if user has not unlocked it', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);

      await expect(
        service.equipItem('user-1', { themeId: 'theme-cyberpunk' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('getLeaderboard (competitive leagues & periods)', () => {
    it('should forbid viewing project leaderboard if requester is not a member', async () => {
      prisma.projectMember.findUnique.mockResolvedValue(null);

      await expect(
        service.getLeaderboard('outsider-user', 'proj-secret-1', 'all'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should return all-time leaderboard with league tiers, ranks, and current user standing with rival', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'user-legend',
          username: 'legend_dev',
          avatarUrl: null,
          level: 10,
          xp: 1800,
          currentStreak: 12,
          longestStreak: 15,
          equippedTheme: null,
          equippedMedal: null,
          equippedFrame: null,
          equippedTitle: null,
        },
        {
          id: 'user-1',
          username: 'gamer_one',
          avatarUrl: null,
          level: 5,
          xp: 600,
          currentStreak: 4,
          longestStreak: 5,
          equippedTheme: null,
          equippedMedal: null,
          equippedFrame: null,
          equippedTitle: null,
        },
        {
          id: 'user-bronze',
          username: 'rookie',
          avatarUrl: null,
          level: 1,
          xp: 50,
          currentStreak: 1,
          longestStreak: 1,
          equippedTheme: null,
          equippedMedal: null,
          equippedFrame: null,
          equippedTitle: null,
        },
      ]);

      const result = await service.getLeaderboard('user-1', undefined, 'all');

      expect(result.period).toBe('all');
      expect(result.entries).toHaveLength(3);
      expect(result.entries[0].league).toBe('LEGEND');
      expect(result.entries[0].rank).toBe(1);
      expect(result.entries[0].isTopThree).toBe(true);
      expect(result.entries[1].league).toBe('GOLD');
      expect(result.entries[2].league).toBe('BRONZE');
      expect(result.myStanding).toEqual({
        rank: 2,
        league: 'GOLD',
        xp: 600,
        xpToNextRank: 1200,
        rivalUsername: 'legend_dev',
      });
    });

    it('should aggregate last 7 days XP for weekly leaderboard period and assign leagues', async () => {
      prisma.projectMember.findUnique.mockResolvedValue({
        projectId: 'proj-1',
        userId: 'user-1',
        role: 'MEMBER',
      });
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'user-1',
          username: 'gamer_one',
          avatarUrl: null,
          level: 5,
          xp: 2000,
          currentStreak: 4,
          longestStreak: 5,
          equippedTheme: null,
          equippedMedal: null,
          equippedFrame: null,
          equippedTitle: null,
        },
        {
          id: 'user-2',
          username: 'weekly_champ',
          avatarUrl: null,
          level: 3,
          xp: 500,
          currentStreak: 7,
          longestStreak: 7,
          equippedTheme: null,
          equippedMedal: null,
          equippedFrame: null,
          equippedTitle: null,
        },
      ]);
      prisma.activityLog.groupBy.mockResolvedValue([
        { userId: 'user-1', _sum: { xpEarned: 180 } },
        { userId: 'user-2', _sum: { xpEarned: 520 } },
      ]);

      const result = await service.getLeaderboard('user-1', 'proj-1', 'weekly');

      expect(result.period).toBe('weekly');
      expect(prisma.activityLog.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ['userId'],
          _sum: { xpEarned: true },
        }),
      );
      expect(result.entries[0].userId).toBe('user-2');
      expect(result.entries[0].xp).toBe(520);
      expect(result.entries[0].league).toBe('GOLD');
      expect(result.entries[1].userId).toBe('user-1');
      expect(result.entries[1].xp).toBe(180);
      expect(result.entries[1].league).toBe('SILVER');
      expect(result.myStanding).toEqual({
        rank: 2,
        league: 'SILVER',
        xp: 180,
        xpToNextRank: 340,
        rivalUsername: 'weekly_champ',
      });
    });
  });
});
