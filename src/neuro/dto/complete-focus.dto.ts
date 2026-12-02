import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class CompleteFocusDto {
  @ApiPropertyOptional({
    example: 25,
    description:
      'Optional actual elapsed focus minutes (0 to 180). If omitted, calculated from session startedAt.',
    minimum: 0,
    maximum: 180,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  actualMinutes?: number;
}
