import { Module } from '@nestjs/common';
import { DemoRequestsController } from './demo-requests.controller.js';
import { PublicDemoRequestsController } from './public-demo-requests.controller.js';
import { DemoRequestsService } from './demo-requests.service.js';

@Module({
  controllers: [DemoRequestsController, PublicDemoRequestsController],
  providers: [DemoRequestsService],
})
export class DemoRequestsModule {}
