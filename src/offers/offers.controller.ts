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
import { CreateOfferDto } from './dto/create-offer.dto.js';
import { QueryOffersDto } from './dto/query-offers.dto.js';
import { UpdateOfferDto } from './dto/update-offer.dto.js';
import { OffersService } from './offers.service.js';

@Controller('offers')
// Membership-gated (Offers): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class OffersController {
  constructor(private readonly offers: OffersService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryOffersDto) {
    return this.offers.list(user, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: QueryOffersDto,
  ) {
    return this.offers.findOne(user, id, query.companyId);
  }

  @Post()
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOfferDto) {
    return this.offers.create(user, dto);
  }

  @Patch(':id')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateOfferDto,
  ) {
    return this.offers.update(user, id, dto);
  }
}
