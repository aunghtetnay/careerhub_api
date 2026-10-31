import { Module } from '@nestjs/common';
import { OffersController } from './offers.controller.js';
import { OffersService } from './offers.service.js';
import { OffersScheduler } from './offers.scheduler.js';

@Module({
  controllers: [OffersController],
  providers: [OffersService, OffersScheduler],
})
export class OffersModule {}
