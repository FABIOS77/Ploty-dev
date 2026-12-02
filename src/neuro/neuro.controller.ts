import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CompleteFocusDto } from './dto/complete-focus.dto';
import { StartFocusDto } from './dto/start-focus.dto';
import { NeuroService } from './neuro.service';

@ApiTags('neuro')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('neuro')
export class NeuroController {
  constructor(private readonly neuroService: NeuroService) {}

  @Get('status')
  @ApiOperation({
    summary: 'Get neuro-gamification status (GABA wellness, daily quests, active focus)',
    description:
      'Returns today cognitive wellness load, daily quests with UTC reset countdown, and any active focus session.',
  })
  @ApiResponse({ status: 200, description: 'Neuro status retrieved' })
  async getStatus(@CurrentUser('id') userId: string) {
    return this.neuroService.getStatus(userId);
  }

  @Post('focus/start')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Start a deep-focus session',
    description:
      'Abandons any previous active focus session for the user and starts a new ACTIVE focus timer (5-90 minutes).',
  })
  @ApiResponse({ status: 201, description: 'Focus session started' })
  @ApiResponse({ status: 403, description: 'Access denied to linked activity' })
  @ApiResponse({ status: 404, description: 'Linked activity not found' })
  async startFocusSession(
    @CurrentUser('id') userId: string,
    @Body() dto: StartFocusDto,
  ) {
    return this.neuroService.startFocusSession(userId, dto);
  }

  @Post('focus/:id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete an active focus session',
    description:
      'Completes the focus session, evaluates Noradrenaline rewards (requires >= 80% completion), and updates user XP, coins, level and focus minutes.',
  })
  @ApiParam({ name: 'id', description: 'Focus session UUID' })
  @ApiResponse({ status: 200, description: 'Focus session completed' })
  @ApiResponse({ status: 400, description: 'Focus session is not active' })
  @ApiResponse({ status: 403, description: 'Access denied to focus session' })
  @ApiResponse({ status: 404, description: 'Focus session not found' })
  async completeFocusSession(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) sessionId: string,
    @Body() dto: CompleteFocusDto,
  ) {
    return this.neuroService.completeFocusSession(userId, sessionId, dto);
  }

  @Post('focus/:id/abandon')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Abandon an active focus session',
    description:
      'Marks the active focus session as ABANDONED and records elapsed minutes without granting XP.',
  })
  @ApiParam({ name: 'id', description: 'Focus session UUID' })
  @ApiResponse({ status: 200, description: 'Focus session abandoned' })
  @ApiResponse({ status: 400, description: 'Focus session is not active' })
  @ApiResponse({ status: 403, description: 'Access denied to focus session' })
  @ApiResponse({ status: 404, description: 'Focus session not found' })
  async abandonFocusSession(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) sessionId: string,
  ) {
    return this.neuroService.abandonFocusSession(userId, sessionId);
  }

  @Post('gaba/rest-shield')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a GABA Rest Shield',
    description:
      'Consumes 1 rest shield (max 1 per UTC day) to protect the user streak today without burnout penalty.',
  })
  @ApiResponse({ status: 200, description: 'Rest shield activated' })
  @ApiResponse({
    status: 400,
    description: 'No rest shields available or already used today',
  })
  async activateRestShield(@CurrentUser('id') userId: string) {
    return this.neuroService.activateRestShield(userId);
  }

  @Post('gaba/zen-complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete a GABA Zen pause session',
    description:
      'Increments zenSessionsCompleted and awards +15 serene XP up to 3 times per UTC day.',
  })
  @ApiResponse({ status: 200, description: 'Zen session recorded' })
  async completeZenSession(@CurrentUser('id') userId: string) {
    return this.neuroService.completeZenSession(userId);
  }

  @Get('achievements/tree')
  @ApiOperation({
    summary: 'Get evaluated achievement skill tree',
    description:
      'Returns all achievement nodes across Dopamine, Noradrenaline, GABA and Mastery branches evaluated against current user metrics.',
  })
  @ApiResponse({ status: 200, description: 'Achievement tree retrieved' })
  async getAchievementTree(@CurrentUser('id') userId: string) {
    return this.neuroService.getAchievementTree(userId);
  }

  @Post('achievements/:nodeId/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Claim an unlocked achievement node',
    description:
      'Atomically claims an unlocked achievement node (validating parent prerequisite) and awards its XP and coin rewards.',
  })
  @ApiParam({ name: 'nodeId', description: 'Achievement node UUID' })
  @ApiResponse({ status: 200, description: 'Achievement claimed and rewards awarded' })
  @ApiResponse({ status: 400, description: 'Achievement locked or parent not claimed' })
  @ApiResponse({ status: 404, description: 'Achievement node not found' })
  @ApiResponse({ status: 409, description: 'Achievement already claimed' })
  async claimAchievement(
    @CurrentUser('id') userId: string,
    @Param('nodeId', ParseUUIDPipe) nodeId: string,
  ) {
    return this.neuroService.claimAchievement(userId, nodeId);
  }
}
