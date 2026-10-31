import { Module } from '@nestjs/common';
import { HiresController } from './hires.controller.js';
import { HiresService } from './hires.service.js';

@Module({
  controllers: [HiresController],
  providers: [HiresService],
})
export class HiresModule {}
