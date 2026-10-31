import { Module } from '@nestjs/common';
import { PortalController } from './portal.controller.js';
import { PortalService } from './portal.service.js';
import { RoleMatcher } from './role-matcher.js';

@Module({
  controllers: [PortalController],
  providers: [PortalService, RoleMatcher],
})
export class PortalModule {}
