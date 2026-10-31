import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireStaffRole } from '../auth/decorators/require-staff-role.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { StaffRoleGuard } from '../auth/guards/staff-role.guard.js';
import { ActiveMembershipGuard } from '../auth/guards/active-membership.guard.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { InviteUserDto } from './dto/invite-user.dto.js';
import { QueryUsersDto } from './dto/query-users.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UsersService } from './users.service.js';

// Settings → Team and roles. Reads (`GET`) are open to any signed-in `STAFF`
// member — every Owner/Approvers/Panel/Hiring-manager picker across
// Candidates/Offers/Interviews/Onboarding/Jobs needs the roster regardless of
// the caller's own role. Writes (invite/role-change/deactivate) are
// `ADMIN`-only, matching the permissions legend already shown on this screen
// ("Admin: Full access, including settings...").
@Controller('users')
// Membership-gated (Settings → Team and roles): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryUsersDto) {
    return this.users.listStaff(user, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: QueryUsersDto,
  ) {
    return this.users.findStaffMember(user, id, query.companyId);
  }

  @Post()
  @RequireType('STAFF')
  @RequireStaffRole('ADMIN')
  invite(@CurrentUser() user: AuthenticatedUser, @Body() dto: InviteUserDto) {
    return this.users.invite(user, dto);
  }

  @Patch(':id')
  @RequireType('STAFF')
  @RequireStaffRole('ADMIN')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.users.update(user, id, dto);
  }

  @Post(':id/resend-invite')
  @HttpCode(HttpStatus.OK)
  @RequireType('STAFF')
  @RequireStaffRole('ADMIN')
  resendInvite(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.users.resendInvite(user, id);
  }
}
