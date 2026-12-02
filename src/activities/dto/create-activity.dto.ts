import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ActivityPriority,
  ActivityType,
  RecurrencePattern,
  TrackingMode,
} from '@prisma/client';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateActivityDto {
  @ApiProperty({
    example: 'Deploy Kubernetes cluster',
    description: 'Title of the activity or habit',
  })
  @IsString()
  @IsNotEmpty({ message: 'Activity title is required' })
  title!: string;

  @ApiPropertyOptional({
    example: 'Configure Helm charts and ingress controllers',
    description: 'Detailed description of the action',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    enum: ActivityType,
    example: ActivityType.SINGLE,
    default: ActivityType.SINGLE,
  })
  @IsEnum(ActivityType)
  @IsOptional()
  type?: ActivityType;

  @ApiPropertyOptional({
    enum: RecurrencePattern,
    example: RecurrencePattern.NONE,
    default: RecurrencePattern.NONE,
  })
  @IsEnum(RecurrencePattern)
  @IsOptional()
  recurrence?: RecurrencePattern;

  @ApiPropertyOptional({
    example: 1,
    description: 'Interval for recurrence (e.g. every 1 day, every 2 weeks)',
    default: 1,
  })
  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  recurrenceInterval?: number;

  @ApiPropertyOptional({
    enum: ActivityPriority,
    example: ActivityPriority.MEDIUM,
    default: ActivityPriority.MEDIUM,
  })
  @IsEnum(ActivityPriority)
  @IsOptional()
  priority?: ActivityPriority;

  @ApiPropertyOptional({
    example: 50,
    description: 'XP earned upon completion (0-500, capped by priority). Auto-calculated if omitted.',
  })
  @IsInt()
  @Min(0)
  @Max(500)
  @IsOptional()
  xpReward?: number;

  @ApiPropertyOptional({
    example: 15,
    description: 'Coins earned upon completion (0-250, capped by priority). Auto-calculated if omitted.',
  })
  @IsInt()
  @Min(0)
  @Max(250)
  @IsOptional()
  coinReward?: number;

  @ApiPropertyOptional({
    example: '2026-11-10T18:00:00.000Z',
    description: 'Target due date for the activity',
  })
  @IsDateString()
  @IsOptional()
  dueDate?: string;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description:
      'Optional Project UUID to which this activity belongs. Omit to create an independent personal activity.',
  })
  @IsOptional()
  @IsUUID(undefined, {
    message: 'El identificador del proyecto debe ser un UUID válido',
  })
  projectId?: string;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440001',
    description: 'User UUID assigned to this activity',
  })
  @IsUUID()
  @IsOptional()
  assigneeId?: string;

  @ApiPropertyOptional({
    enum: TrackingMode,
    example: TrackingMode.CHECKLIST,
    default: TrackingMode.CHECKLIST,
    description: 'Tracking mode: CHECKLIST (binary) or COUNTER (quantitative goal)',
  })
  @IsOptional()
  @IsEnum(TrackingMode)
  trackingMode?: TrackingMode;

  @ApiPropertyOptional({
    example: 8,
    description: 'Target value required when trackingMode is COUNTER (1 to 1,000,000)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000000)
  targetValue?: number;

  @ApiPropertyOptional({
    example: 'vasos',
    description: 'Measurement unit for COUNTER activities (max 30 characters)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  unit?: string;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Default step increment for COUNTER activities (1 to 100,000)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  stepValue?: number;

  @ApiPropertyOptional({
    example: 'Salud',
    description: 'Optional category tag for the activity (max 40 characters)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  category?: string;
}
