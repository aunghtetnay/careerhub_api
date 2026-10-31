import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { MembershipService } from './membership.service.js';
import { RequestMembershipDto } from './dto/request-membership.dto.js';
import { ActivateMembershipDto } from './dto/activate-membership.dto.js';

/**
 * Deliberately **not** behind `ActiveMembershipGuard`. This is the one part
 * of the product a company without a membership must be able to reach —
 * gating it would leave a new customer with no way to become one.
 */
@Controller('membership')
@UseGuards(JwtAuthGuard, UserTypeGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class MembershipController {
  constructor(private readonly membership: MembershipService) {}

  /** Static today, but served rather than bundled so prices can change
   * without a frontend deploy. */
  @Get('plans')
  plans() {
    return this.membership.listPlans();
  }

  @Get()
  view(@CurrentUser() user: AuthenticatedUser, @Query('companyId') companyId?: string) {
    return this.membership.view(user, companyId);
  }

  /** Any signed-in staff member may ask — deciding to buy is not a
   * permission the app should model, and an ADMIN-only rule here would
   * strand a company whose only admin has left. */
  @Post('request')
  @HttpCode(HttpStatus.OK)
  request(@CurrentUser() user: AuthenticatedUser, @Body() dto: RequestMembershipDto) {
    return this.membership.request(user, dto);
  }

  // --- Offline processing, Career Hub staff only -------------------------
  // The activation path. `PLATFORM_OPERATOR` is the only type that reaches
  // these: a company being able to activate its own membership would make
  // the entire gate decorative.

  @Get(':companyId/requests')
  @RequireType('PLATFORM_OPERATOR')
  requests(@Param('companyId') companyId: string) {
    return this.membership.listRequests(companyId);
  }

  @Post(':companyId/activate')
  @HttpCode(HttpStatus.OK)
  @RequireType('PLATFORM_OPERATOR')
  activate(@Param('companyId') companyId: string, @Body() dto: ActivateMembershipDto) {
    return this.membership.activate(companyId, dto);
  }

  @Post(':companyId/expire')
  @HttpCode(HttpStatus.OK)
  @RequireType('PLATFORM_OPERATOR')
  expire(@Param('companyId') companyId: string) {
    return this.membership.expire(companyId);
  }
}
