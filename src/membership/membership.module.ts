import { Module } from '@nestjs/common';
import { MembershipController } from './membership.controller.js';
import { MembershipService } from './membership.service.js';
import { MembershipScheduler } from './membership.scheduler.js';

@Module({
  controllers: [MembershipController],
  providers: [MembershipService, MembershipScheduler],
  // `ActiveMembershipGuard` reads `MembershipService`'s static helpers only,
  // so it needs no injection of this service — but exporting keeps the
  // option open for a module that wants the instance.
  exports: [MembershipService],
})
export class MembershipModule {}
