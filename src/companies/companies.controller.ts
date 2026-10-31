import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { CompaniesService } from './companies.service.js';
import { UpdateCompanyDto } from './dto/update-company.dto.js';
import { QueryCompaniesDto } from './dto/query-companies.dto.js';

// `PATCH` deliberately carries no `@RequireStaffRole` — it's reachable by
// both a `STAFF` `ADMIN` (own company's profile) and a `PLATFORM_OPERATOR`
// (any company's status), and `CompaniesService.update` is what tells those
// two apart. See that method's own comment for why the split can't live in
// a guard decorator here.
@Controller('companies')
@UseGuards(JwtAuthGuard, UserTypeGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Get()
  @RequireType('PLATFORM_OPERATOR')
  list(@Query() query: QueryCompaniesDto) {
    return this.companies.list(query);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.companies.findOne(user, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCompanyDto,
  ) {
    return this.companies.update(user, id, dto);
  }
}
