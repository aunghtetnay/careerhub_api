import { Module } from '@nestjs/common';
import { PipelineStagesController } from './pipeline-stages.controller.js';
import { PipelineStagesService } from './pipeline-stages.service.js';

@Module({
  controllers: [PipelineStagesController],
  providers: [PipelineStagesService],
})
export class PipelineStagesModule {}
