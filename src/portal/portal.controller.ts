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
import { UserTypeGuard } from '../auth/guards/user-type.guard.js';
import { ApplyJobDto } from './dto/apply-job.dto.js';
import { RequestAvatarUploadDto } from './dto/request-avatar-upload.dto.js';
import { RequestResumeUploadDto } from './dto/request-resume-upload.dto.js';
import { RespondOfferDto } from './dto/respond-offer.dto.js';
import { ScheduleInterviewDto } from './dto/schedule-interview.dto.js';
import { UpdatePreferencesDto } from './dto/update-preferences.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PortalService } from './portal.service.js';

// The seeker portal's own self-service surface. Every route acts on the
// caller's own data only, keyed off `user.sub` (the session's own JWT
// subject) — never a client-supplied id, same rule `resolveCompanyId`
// enforces for `STAFF` elsewhere. One `@RequireType('CANDIDATE')` for the
// whole controller since every route here is candidate self-service.
@Controller('portal')
@UseGuards(JwtAuthGuard, UserTypeGuard)
@RequireType('CANDIDATE')
export class PortalController {
  constructor(
    private readonly portal: PortalService,
    private readonly notifications: NotificationsService,
  ) {}

  /** One page of open jobs ranked against the candidate's preferences and
   * position (`page`, `pageSize` ≤ 50, default 10), plus `matches` — every
   * match as a light `{ id, matchScore, matchReasons }` so a list page can
   * badge cards without fetching every recommended job in full. `limit` is
   * the older name for `pageSize`, still accepted. */
  @Get('jobs/recommended')
  recommendedJobs(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('limit') limit?: string,
  ) {
    const int = (value: string | undefined, fallback: number, max: number) => {
      const parsed = Number.parseInt(value ?? '', 10);
      return Number.isNaN(parsed) ? fallback : Math.min(Math.max(parsed, 1), max);
    };
    return this.portal.recommendedJobs(
      user.sub,
      int(page, 1, 10_000),
      int(pageSize ?? limit, 10, 50),
    );
  }

  @Post('jobs/:jobId/apply')
  apply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('jobId') jobId: string,
    @Body() dto: ApplyJobDto,
  ) {
    return this.portal.applyToJob(user.sub, jobId, dto);
  }

  // --- Notifications ------------------------------------------------
  // Candidate-scoped by `@CurrentUser()`, never by a path param, so one
  // seeker can never read or clear another's.

  @Get('notifications')
  listNotifications(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.list(user.sub);
  }

  @Get('notifications/unread-count')
  async unreadCount(@CurrentUser() user: AuthenticatedUser) {
    return { count: await this.notifications.unreadCount(user.sub) };
  }

  @Patch('notifications/:id/read')
  markNotificationRead(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.notifications.markRead(user.sub, id);
  }

  @Post('notifications/read-all')
  markAllNotificationsRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.markAllRead(user.sub);
  }

  @Get('applications')
  listApplications(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.listApplications(user.sub);
  }

  @Get('applications/:id')
  getApplication(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.portal.getApplication(user.sub, id);
  }

  @Post('applications/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  withdrawApplication(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.portal.withdrawApplication(user.sub, id);
  }

  // No body either direction — same `@HttpCode(HttpStatus.NO_CONTENT)`
  // pattern `AuthController.logout` already uses for an action with nothing
  // meaningful to return; `apiFetch` already special-cases 204 as "don't
  // parse a body."
  @Post('jobs/:jobId/save')
  @HttpCode(HttpStatus.NO_CONTENT)
  saveJob(@CurrentUser() user: AuthenticatedUser, @Param('jobId') jobId: string) {
    return this.portal.saveJob(user.sub, jobId);
  }

  @Delete('jobs/:jobId/save')
  @HttpCode(HttpStatus.NO_CONTENT)
  unsaveJob(@CurrentUser() user: AuthenticatedUser, @Param('jobId') jobId: string) {
    return this.portal.unsaveJob(user.sub, jobId);
  }

  @Get('saved-jobs')
  listSavedJobs(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.listSavedJobs(user.sub);
  }

  @Get('interviews')
  listInterviews(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.listInterviews(user.sub);
  }

  @Patch('interviews/:id/schedule')
  scheduleInterview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ScheduleInterviewDto,
  ) {
    return this.portal.scheduleInterview(user.sub, id, dto.scheduledAt);
  }

  @Get('offers')
  listOffers(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.listOffers(user.sub);
  }

  @Patch('offers/:id/respond')
  respondToOffer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RespondOfferDto,
  ) {
    return this.portal.respondToOffer(user.sub, id, dto.status);
  }

  @Get('profile')
  getProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.getProfile(user.sub);
  }

  @Patch('profile')
  updateProfile(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateProfileDto) {
    return this.portal.updateProfile(user.sub, dto);
  }

  @Post('profile/avatar-upload-url')
  requestAvatarUploadUrl(@CurrentUser() user: AuthenticatedUser, @Body() dto: RequestAvatarUploadDto) {
    return this.portal.getAvatarUploadUrl(user.sub, dto.fileName, dto.contentType, dto.contentLength);
  }

  @Post('profile/resume-upload-url')
  requestResumeUploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestResumeUploadDto,
  ) {
    return this.portal.getResumeUploadUrl(
      user.sub,
      dto.fileName,
      dto.contentType,
      dto.contentLength,
    );
  }

  @Get('preferences')
  getPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.getPreferences(user.sub);
  }

  @Patch('preferences')
  updatePreferences(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdatePreferencesDto) {
    return this.portal.updatePreferences(user.sub, dto);
  }

  @Get('settings')
  getSettings(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.getSettings(user.sub);
  }

  @Patch('settings')
  updateSettings(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateSettingsDto) {
    return this.portal.updateSettings(user.sub, dto);
  }
}
