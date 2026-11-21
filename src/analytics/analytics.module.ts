import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';
import { SummaryService } from './summary.service.js';

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, SummaryService],
})
export class AnalyticsModule {}
