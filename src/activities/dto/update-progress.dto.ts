import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

export class UpdateProgressDto {
  @ApiProperty({
    example: 1,
    description:
      'Signed integer delta to apply to counter progress (positive increments, negative decrements)',
    minimum: -1000000,
    maximum: 1000000,
  })
  @IsInt()
  @Min(-1000000)
  @Max(1000000)
  delta!: number;
}
