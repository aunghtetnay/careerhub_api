import { Module } from '@nestjs/common';
import { JobsController } from './jobs.controller.js';
import { PublicJobsController } from './public-jobs.controller.js';
import { JobsService } from './jobs.service.js';

@Module({
  controllers: [JobsController, PublicJobsController],
  providers: [JobsService],
})
export class JobsModule {}
