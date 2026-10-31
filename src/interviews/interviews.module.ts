import { Module } from '@nestjs/common';
import { InterviewsController } from './interviews.controller.js';
import { InterviewsService } from './interviews.service.js';
import { ScorecardsService } from './scorecards.service.js';
import { InterviewsScheduler } from './interviews.scheduler.js';

@Module({
  controllers: [InterviewsController],
  providers: [InterviewsService, ScorecardsService, InterviewsScheduler],
})
export class InterviewsModule {}
