import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequireType } from '../auth/decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { StaffRoleGuard } from '../auth/guards/staff-role.guard.js';
import { ActiveMembershipGuard } from '../auth/guards/active-membership.guard.js';
import { RequireStaffRole } from '../auth/decorators/require-staff-role.decorator.js';
import { HIRING_WRITE_ROLES } from '../auth/staff-permissions.js';
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { CreateInterviewDto } from './dto/create-interview.dto.js';
import { QueryInterviewsDto } from './dto/query-interviews.dto.js';
import { UpdateInterviewDto } from './dto/update-interview.dto.js';
import { SubmitScorecardDto } from './dto/submit-scorecard.dto.js';
import { InterviewsService } from './interviews.service.js';
import { ScorecardsService } from './scorecards.service.js';

@Controller('interviews')
// Membership-gated (Interviews): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class InterviewsController {
  constructor(
    private readonly interviews: InterviewsService,
    private readonly scorecards: ScorecardsService,
  ) {}

  // --- Scorecards -------------------------------------------------------
  // Deliberately NOT behind `HIRING_WRITE_ROLES`: writing feedback on a round
  // is the one hiring action an INTERVIEWER exists to perform. Scoping is by
  // company (through `InterviewsService.findOne`) and, for edits and
  // deletes, by authorship.

  @Get(':id/scorecards')
  listScorecards(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.scorecards.list(user, id);
  }

  @Post(':id/scorecards')
  submitScorecard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SubmitScorecardDto,
  ) {
    return this.scorecards.submit(user, id, dto);
  }

  @Delete(':id/scorecards/:scorecardId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeScorecard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('scorecardId') scorecardId: string,
  ) {
    return this.scorecards.remove(user, id, scorecardId);
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryInterviewsDto) {
    return this.interviews.list(user, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: QueryInterviewsDto,
  ) {
    return this.interviews.findOne(user, id, query.companyId);
  }

  @Post()
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateInterviewDto) {
    return this.interviews.create(user, dto);
  }

  @Patch(':id')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateInterviewDto,
  ) {
    return this.interviews.update(user, id, dto);
  }
}
