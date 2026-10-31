import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { StaffRoleGuard } from '../auth/guards/staff-role.guard.js';
import { ActiveMembershipGuard } from '../auth/guards/active-membership.guard.js';
import { RequireStaffRole } from '../auth/decorators/require-staff-role.decorator.js';
import { HIRING_WRITE_ROLES } from '../auth/staff-permissions.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { CreateHireDto } from './dto/create-hire.dto.js';
import { QueryHiresDto } from './dto/query-hires.dto.js';
import { UpdateHireDto } from './dto/update-hire.dto.js';
import { HiresService } from './hires.service.js';

@Controller('hires')
// Membership-gated (Onboarding): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class HiresController {
  constructor(private readonly hires: HiresService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryHiresDto) {
    return this.hires.list(user, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: QueryHiresDto,
  ) {
    return this.hires.findOne(user, id, query.companyId);
  }

  @Post()
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateHireDto) {
    return this.hires.create(user, dto);
  }

  @Patch(':id')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateHireDto,
  ) {
    return this.hires.update(user, id, dto);
  }
}
