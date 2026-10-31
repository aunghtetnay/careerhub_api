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
import { CandidateNotesService } from './candidate-notes.service.js';
import { CandidatesService } from './candidates.service.js';
import { CreateNoteDto } from './dto/create-note.dto.js';
import { CreateCandidateDto } from './dto/create-candidate.dto.js';
import { QueryCandidatesDto } from './dto/query-candidates.dto.js';
import { UpdateCandidateDto } from './dto/update-candidate.dto.js';
import { BulkUpdateCandidatesDto } from './dto/bulk-update-candidates.dto.js';

@Controller('candidates')
// Membership-gated (Candidate Pipeline): a company without a live membership
// is refused here, not merely denied a sidebar link.
@UseGuards(JwtAuthGuard, UserTypeGuard, StaffRoleGuard, ActiveMembershipGuard)
@RequireType('STAFF', 'PLATFORM_OPERATOR')
export class CandidatesController {
  constructor(
    private readonly candidates: CandidatesService,
    private readonly notes: CandidateNotesService,
  ) {}

  // --- Notes ------------------------------------------------------------
  // Readable by every staff role, INTERVIEWER included — the context is the
  // point. Writing is not behind `HIRING_WRITE_ROLES` either: an interviewer
  // leaving a remark after a round is exactly the intended use. Deletion is
  // by authorship, enforced in the service.

  @Get(':id/notes')
  listNotes(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.notes.list(user, id);
  }

  @Post(':id/notes')
  createNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateNoteDto,
  ) {
    return this.notes.create(user, id, dto);
  }

  @Delete(':id/notes/:noteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('noteId') noteId: string,
  ) {
    return this.notes.remove(user, id, noteId);
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryCandidatesDto) {
    return this.candidates.list(user, query);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: QueryCandidatesDto,
  ) {
    return this.candidates.findOne(user, id, query.companyId);
  }

  // Wrapped in `{ profile }` rather than returned bare — NestJS sends a
  // bare `null`/`undefined` handler result as an empty body (no
  // `Content-Type`, `Content-Length: 0`), not the JSON literal `null`,
  // which would break `apiFetch`'s `res.json()` call FE-side. Wrapping in
  // an object means there's always real JSON to parse, `profile: null`
  // included.
  @Get(':id/profile')
  async getProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: QueryCandidatesDto,
  ) {
    const [profile, applicationResume] = await Promise.all([
      this.candidates.getProfile(user, id, query.companyId),
      this.candidates.getApplicationResume(user, id, query.companyId),
    ]);
    return { profile, applicationResume };
  }

  @Post()
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCandidateDto) {
    return this.candidates.create(user, dto);
  }

  /**
   * Declared before `PATCH :id` on purpose — Nest matches routes in
   * declaration order, and `:id` would otherwise swallow `/bulk` and try to
   * update a candidate with that id.
   */
  @Patch('bulk')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  bulkUpdate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BulkUpdateCandidatesDto,
  ) {
    return this.candidates.bulkUpdate(user, dto);
  }

  /** Readable by every staff role, INTERVIEWER included, same as notes —
   * knowing how long someone has been waiting is context, not a write. */
  @Get(':id/stage-history')
  stageHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('companyId') companyId?: string,
  ) {
    return this.candidates.listStageHistory(user, id, companyId);
  }

  @Patch(':id')
  @RequireType('STAFF')
  @RequireStaffRole(...HIRING_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCandidateDto,
  ) {
    return this.candidates.update(user, id, dto);
  }
}
