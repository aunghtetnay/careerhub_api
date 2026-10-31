import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { StaffRoleGuard } from '../auth/guards/staff-role.guard.js';
import { ActiveMembershipGuard } from '../auth/guards/active-membership.guard.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { AnalyticsService } from './analytics.service.js';
import { QueryPipelineReportDto } from './dto/query-pipeline-report.dto.js';

/**
 * Read-only, and open to any signed-in `STAFF` role — including INTERVIEWER.
 * These are aggregates over the company's own pipeline with no individual
 * candidate in them, so there is nothing here a team member should be walled
 * off from, same reasoning `PipelineStagesController` applies to reads.
 */
@Controller('analytics')
// Membership-gated (Analytics): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('pipeline')
  pipeline(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryPipelineReportDto) {
    return this.analytics.pipelineReport(user, query);
  }
}
