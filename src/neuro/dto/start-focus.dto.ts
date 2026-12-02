import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class StartFocusDto {
  @ApiProperty({
    example: 25,
    description: 'Planned focus session duration in minutes (5 to 90)',
    minimum: 5,
    maximum: 90,
  })
  @IsInt()
  @Min(5)
  @Max(90)
  plannedMinutes!: number;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Optional Activity UUID to link this focus session to',
  })
  @IsOptional()
  @IsUUID()
  activityId?: string;
}
