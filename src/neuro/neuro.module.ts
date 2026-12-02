import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NeuroController } from './neuro.controller';
import { NeuroService } from './neuro.service';

@Module({
  imports: [PrismaModule],
  controllers: [NeuroController],
  providers: [NeuroService],
  exports: [NeuroService],
})
export class NeuroModule {}
