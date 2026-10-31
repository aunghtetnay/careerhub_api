import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireStaffRole } from '../auth/decorators/require-staff-role.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { StaffRoleGuard } from '../auth/guards/staff-role.guard.js';
import { ActiveMembershipGuard } from '../auth/guards/active-membership.guard.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { QueryPipelineStagesDto } from './dto/query-pipeline-stages.dto.js';
import { UpdatePipelineStageDto } from './dto/update-pipeline-stage.dto.js';
import { PipelineStagesService } from './pipeline-stages.service.js';

// Settings → Pipeline stages. Reads (`GET`) are open to any signed-in `STAFF`
// member — the kanban board, candidate grid, dashboard, and Analytics all
// need the per-company label/order to render a stage's name regardless of
// the caller's own role. Writes (rename/reorder) are `ADMIN`-only, same rule
// `UsersController` already applies to Team and roles.
@Controller('pipeline-stages')
// Membership-gated (Settings → Pipeline stages): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class PipelineStagesController {
  constructor(private readonly pipelineStages: PipelineStagesService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryPipelineStagesDto) {
    return this.pipelineStages.list(user, query.companyId);
  }

  @Patch(':id')
  @RequireType('STAFF')
  @RequireStaffRole('ADMIN')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdatePipelineStageDto,
  ) {
    return this.pipelineStages.update(user, id, dto);
  }
}
