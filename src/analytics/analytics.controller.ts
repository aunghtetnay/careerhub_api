import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { StaffRoleGuard } from '../auth/guards/staff-role.guard.js';
import { CompanyAccessGuard } from '../auth/guards/company-access.guard.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { AnalyticsService } from './analytics.service.js';
import { QueryPipelineReportDto } from './dto/query-pipeline-report.dto.js';
import { QuerySummaryDto } from './dto/query-summary.dto.js';
import { SummaryService } from './summary.service.js';

/**
 * Read-only, and open to any signed-in `STAFF` role — including INTERVIEWER.
 * These are aggregates over the company's own pipeline with no individual
 * candidate in them, so there is nothing here a team member should be walled
 * off from, same reasoning `PipelineStagesController` applies to reads.
 */
@Controller('analytics')
// Membership-gated (Analytics): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, CompanyAccessGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly summaries: SummaryService,
  ) {}

  @Get('pipeline')
  pipeline(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryPipelineReportDto) {
    return this.analytics.pipelineReport(user, query);
  }

  /**
   * "What happened in this period" — the counts a hiring lead asks for by
   * name, each beside the same figure from the period before.
   *
   * Separate from `pipeline` rather than folded into it because the two
   * date the same events differently: the funnel follows a cohort wherever
   * it goes, this counts what occurred inside the window. Returning both
   * from one route would force one of them to lie about its own dates.
   *
   * For a `PLATFORM_OPERATOR`, omitting `companyId` asks about the whole
   * platform rather than failing — the one read in this app where that is
   * a question worth answering.
   */
  @Get('summary')
  summary(@CurrentUser() user: AuthenticatedUser, @Query() query: QuerySummaryDto) {
    return this.summaries.summary(user, query);
  }
}
