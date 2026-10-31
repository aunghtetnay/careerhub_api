import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { StaffRoleGuard } from '../auth/guards/staff-role.guard.js';
import { ActiveMembershipGuard } from '../auth/guards/active-membership.guard.js';
import { RequireStaffRole } from '../auth/decorators/require-staff-role.decorator.js';
import { HIRING_WRITE_ROLES } from '../auth/staff-permissions.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { CreateJobDto } from './dto/create-job.dto.js';
import { QueryJobsDto } from './dto/query-jobs.dto.js';
import { UpdateJobDto } from './dto/update-job.dto.js';
import { JobsService } from './jobs.service.js';

@Controller('jobs')
// Membership-gated (Job Management): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryJobsDto) {
    return this.jobs.list(user, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: QueryJobsDto,
  ) {
    return this.jobs.findOne(user, id, query.companyId);
  }

  @Post()
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateJobDto) {
    return this.jobs.create(user, dto);
  }

  @Patch(':id')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateJobDto,
  ) {
    return this.jobs.update(user, id, dto);
  }

  /** `DELETE` archives rather than deletes — see `JobsService.archive` for
   * why there is no hard delete. */
  @Delete(':id')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  archive(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobs.archive(user, id);
  }

  @Post(':id/restore')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  restore(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobs.restore(user, id);
  }

  @Post(':id/duplicate')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  duplicate(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobs.duplicate(user, id);
  }
}
