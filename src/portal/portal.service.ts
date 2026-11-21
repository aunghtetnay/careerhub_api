import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { toProfileSummary } from '../users/profile-summary.js';
import { publicJobSelect, toPublicJob } from '../jobs/public-job.js';
import { hasPreferences, scoreJob, targetRoles, type JobPreferences } from './job-matching.js';
import { RoleMatcher } from './role-matcher.js';
import type { ApplyJobDto } from './dto/apply-job.dto.js';
import { checkScreeningAnswers } from './screening-answers.js';
import type { UpdatePreferencesDto } from './dto/update-preferences.dto.js';
import type { UpdateProfileDto } from './dto/update-profile.dto.js';
import type { UpdateSettingsDto } from './dto/update-settings.dto.js';
import { RESUME_EXTENSIONS } from './dto/request-resume-upload.dto.js';

// A narrow `select`, not `include` — the full `Job` row carries
// `postedById`/`candidateNames`/`candidates`, the same internal fields
// `PublicJobsController.listPublic()` deliberately never exposes. A
// candidate looking at their own application gets the same public-safe
// shape, not the company's internal view of the requisition.
const jobSummary = {
  select: {
    id: true,
    companyId: true,
    title: true,
    department: true,
    location: true,
    workMode: true,
    employmentType: true,
    postedAt: true,
    tags: true,
    requirements: true,
    openings: true,
    salaryMin: true,
    salaryMax: true,
    salaryCurrency: true,
    closingDate: true,
    company: { select: { companyName: true } },
  },
} as const;

// `DRAFT`/`PENDING_APPROVAL` are internal HR states — an offer only becomes
// the candidate's business once it's actually `SENT` (or already resolved
// from a prior `SENT`). Both `listOffers` and `getApplication`'s nested
// offers filter to this same set.
const preferencesSelect = {
  preferredRoles: true,
  preferredCategories: true,
  preferredLocations: true,
  preferredEmploymentTypes: true,
  preferredWorkModes: true,
} as const;

/** How many recent open jobs the recommender scores — also the most titles
 * one AI prompt carries. */
const RECOMMENDATION_POOL = 200;

/** Below this share of what the candidate asked for, a job isn't a match. */
const MIN_MATCH_PERCENT = 35;

const OFFER_STATUSES_VISIBLE_TO_CANDIDATE = [
  'SENT',
  'ACCEPTED',
  'DECLINED',
  'EXPIRED',
  'WITHDRAWN',
] as const;

@Injectable()
export class PortalService {
  private readonly logger = new Logger(PortalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly roleMatcher: RoleMatcher,
  ) {}

  /** Idempotent — a second call against the same job returns the existing
   * `Candidate` row instead of erroring, so a double-click or a re-render
   * before the FE knows "already applied" can't create a duplicate.
   *
   * Requires a confirmed email address. Applying is the only action a
   * recruiter then acts on believing the address is real, so it is the one
   * thing gated — browsing, saving and editing a profile stay open, because
   * locking someone out of the whole product to enforce verification costs
   * more than it protects. */
  async applyToJob(userId: string, jobId: string, dto: ApplyJobDto = {}) {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: {
        postedBy: { select: { name: true } },
        questions: { orderBy: { order: 'asc' } },
        company: { select: { status: true } },
      },
    });
    // The company clause matches what the public board shows. Without it a
    // suspended company's job stays applicable by direct id even after it
    // vanishes from every listing — and an application nobody will ever read
    // is worse for the candidate than a 404.
    if (!job || job.status !== 'Open' || job.company.status !== 'Active') {
      throw new NotFoundException('Job not found.');
    }
    // Same expiry rule the public board applies, so a job that has stopped
    // being listed cannot still be applied to by direct id.
    if (job.closingDate && job.closingDate.getTime() < Date.now()) {
      throw new NotFoundException('This job is no longer accepting applications.');
    }

    // `include: { job }` on both paths below, matching `listApplications` —
    // the portal maps every application through one mapper that reads
    // `application.job`, so an application returned without it throws in the
    // browser even though the row was written fine.
    const existing = await this.prisma.candidate.findUnique({
      where: { userId_jobId: { userId, jobId } },
      include: { job: jobSummary },
    });
    if (existing) return existing;

    const screeningAnswers = checkScreeningAnswers(job.questions, dto.answers ?? []);

    // Same ownership rule as `updateProfile`: only a key this API issued to
    // this user. The key and its display name travel together or not at all.
    if (dto.resumeKey) {
      this.assertOwnKey(dto.resumeKey, `resumes/${userId}/`);
      if (!dto.resumeFileName) throw new BadRequestException('resumeFileName is required with resumeKey.');
    }

    const applicant = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        name: true,
        email: true,
        skills: true,
        resumeKey: true,
        resumeFileName: true,
        emailVerifiedAt: true,
      },
    });
    // Checked after the idempotency short-circuit above, so an application
    // that already exists still reads back normally.
    if (!applicant.emailVerifiedAt) {
      throw new ForbiddenException('Confirm your email address before applying.');
    }

    const created = await this.prisma.candidate.create({
      data: {
        companyId: job.companyId,
        jobId,
        userId,
        name: applicant.name,
        email: applicant.email,
        role: job.title,
        department: job.department,
        // Whoever posted the job owns its inbound applicants until someone
        // reassigns them; a legacy/seeded job with no poster stays unowned.
        owner: job.postedBy?.name ?? 'Unassigned',
        source: 'CAREERS_PAGE',
        // Snapshot, not a live link: a later profile edit must not silently
        // rewrite what a recruiter has already assessed on this application.
        skills: applicant.skills,
        // Same snapshot reasoning for the CV: a new profile CV uploaded next
        // week must not swap out the one this application was sent with.
        resumeKey: dto.resumeKey ?? applicant.resumeKey,
        resumeFileName: dto.resumeKey ? dto.resumeFileName : applicant.resumeFileName,
        screeningAnswers: screeningAnswers.length ? screeningAnswers : undefined,
        // The opening stage event. `authorName` is "Applicant" rather than a
        // staff name — nobody on the hiring side moved anything; the
        // candidate did, by applying.
        stageEvents: {
          create: { fromStage: null, toStage: 'Applied', authorName: 'Applicant' },
        },
      },
      include: { job: jobSummary },
    });

    await this.notifications.notify({
      userId,
      companyId: job.companyId,
      kind: 'APPLICATION_RECEIVED',
      title: `Application received: ${job.title}`,
      body: `${job.title}: your application has been received and is now at the Applied stage. You will hear from us as it moves.`,
      link: '/portal/applications',
    });

    return created;
  }

  listApplications(userId: string) {
    return this.prisma.candidate.findMany({
      where: { userId },
      orderBy: { lastActivity: 'desc' },
      include: { job: jobSummary },
    });
  }

  async getApplication(userId: string, id: string) {
    const application = await this.prisma.candidate.findFirst({
      where: { id, userId },
      include: {
        job: jobSummary,
        interviews: { orderBy: { scheduledAt: 'asc' } },
        offers: {
          where: { status: { in: [...OFFER_STATUSES_VISIBLE_TO_CANDIDATE] } },
          orderBy: { updatedAt: 'desc' },
        },
      },
    });
    if (!application) throw new NotFoundException('Application not found.');

    // The candidate's own view of their progress. Deliberately only the
    // stage and when it happened: the rejection reason, the internal note
    // and the name of the recruiter who moved them are all internal, and
    // none of them are things to hand a candidate.
    const events = await this.prisma.candidateStageEvent.findMany({
      where: { candidateId: application.id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, toStage: true, createdAt: true },
    });

    return { ...application, timeline: events };
  }

  /**
   * The candidate pulls out. There was no way to do this at all: once
   * applied, an application stayed in someone's pipeline forever.
   *
   * The stage moves to `Rejected` so the recruiter's board is correct — the
   * person is out of the funnel either way — and `withdrawnAt` records that
   * it was the candidate's decision, which is a different fact and one the
   * portal must not confuse with being turned down. The stage event carries
   * `WithdrewOrUnresponsive`, so the rejection breakdown counts it honestly
   * instead of attributing it to the team.
   */
  async withdrawApplication(userId: string, id: string) {
    const application = await this.prisma.candidate.findFirst({
      where: { id, userId },
      include: { job: jobSummary },
    });
    if (!application) throw new NotFoundException('Application not found.');
    if (application.withdrawnAt) {
      throw new BadRequestException('You have already withdrawn this application.');
    }
    // Nothing to withdraw from once it is over. Hired especially: pulling
    // out of a job you accepted is a conversation, not a button.
    if (application.stage === 'Rejected' || application.stage === 'Hired') {
      throw new BadRequestException('This application is already closed.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.candidate.update({
        where: { id: application.id },
        data: { stage: 'Rejected', withdrawnAt: new Date(), lastActivity: new Date() },
      });
      await tx.candidateStageEvent.create({
        data: {
          candidateId: application.id,
          fromStage: application.stage,
          toStage: 'Rejected',
          // No `authorId`: the candidate is a `User`, but not a member of
          // the company whose history this is, and linking them there would
          // make them look like staff in every read of it.
          authorName: `${application.name} (withdrew)`,
          reason: 'WithdrewOrUnresponsive',
        },
      });
    });

    return this.getApplication(userId, id);
  }

  /** Idempotent both ways — saving twice, or unsaving something never
   * saved, are both no-ops rather than errors. */
  async saveJob(userId: string, jobId: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('Job not found.');

    await this.prisma.savedJob.upsert({
      where: { userId_jobId: { userId, jobId } },
      create: { userId, jobId },
      update: {},
    });
  }

  async unsaveJob(userId: string, jobId: string) {
    await this.prisma.savedJob.deleteMany({ where: { userId, jobId } });
  }

  async listSavedJobs(userId: string) {
    const saved = await this.prisma.savedJob.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { job: jobSummary },
    });
    return saved.map((row) => row.job);
  }

  listInterviews(userId: string) {
    return this.prisma.interview.findMany({
      where: { candidate: { userId } },
      orderBy: { scheduledAt: 'asc' },
      include: { candidate: { include: { job: jobSummary } } },
    });
  }

  /** `NEEDS_SCHEDULING` only, and only onto one of the interview's own
   * `proposedSlots` — a candidate can't invent an arbitrary time. */
  async scheduleInterview(userId: string, id: string, scheduledAt: string) {
    const interview = await this.prisma.interview.findFirst({
      where: { id, candidate: { userId } },
    });
    if (!interview) throw new NotFoundException('Interview not found.');
    if (interview.status !== 'NEEDS_SCHEDULING') {
      throw new BadRequestException('This interview is not awaiting scheduling.');
    }

    const target = new Date(scheduledAt).getTime();
    const isProposed = interview.proposedSlots.some((slot) => slot.getTime() === target);
    if (!isProposed) {
      throw new BadRequestException('scheduledAt must be one of the proposed slots.');
    }

    return this.prisma.interview.update({
      where: { id: interview.id },
      data: { scheduledAt: new Date(scheduledAt), status: 'SCHEDULED', proposedSlots: [] },
    });
  }

  listOffers(userId: string) {
    return this.prisma.offer.findMany({
      where: { candidate: { userId }, status: { in: [...OFFER_STATUSES_VISIBLE_TO_CANDIDATE] } },
      orderBy: { updatedAt: 'desc' },
      include: { candidate: { include: { job: jobSummary } } },
    });
  }

  /** Only actionable from `SENT` — an already-answered or expired offer
   * can't be re-responded to. */
  /**
   * The candidate's answer, and the only place in the product where the
   * decisive event actually happens.
   *
   * It used to change the offer's status and nothing else: the candidate
   * stayed at the `Offer` stage, the board still read as though the team
   * were waiting, and nobody was told. The pipeline only became correct if
   * a recruiter happened to notice and move them by hand — which in the
   * live data they had not, leaving an accepted offer beside a candidate
   * who was never marked hired.
   *
   * So the answer drives the stage. Accepting means hired; declining means
   * out, with a reason that can be counted. The recruiter finds out by
   * email rather than by checking.
   */
  async respondToOffer(userId: string, id: string, status: 'ACCEPTED' | 'DECLINED') {
    const offer = await this.prisma.offer.findFirst({
      where: { id, candidate: { userId } },
      include: { candidate: { include: { company: { select: { companyName: true } } } } },
    });
    if (!offer) throw new NotFoundException('Offer not found.');
    if (offer.status !== 'SENT') {
      throw new BadRequestException('This offer is not awaiting a response.');
    }
    // The deadline is the fact; the stored status is settled later by the
    // daily job. Same rule as a lapsed membership — an offer whose date has
    // passed must not still be acceptable just because nothing has run.
    if (offer.expiresAt && offer.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(
        'This offer has expired. Contact the hiring team if you would still like to accept.',
      );
    }

    const accepted = status === 'ACCEPTED';
    const candidate = offer.candidate;
    const nextStage = accepted ? 'Hired' : 'Rejected';
    const responder = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { name: true },
    });

    // One transaction: an offer that reads accepted beside a candidate who
    // was never moved is exactly the inconsistency this replaces.
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.offer.update({
        where: { id: offer.id },
        // The candidate answering is the moment the offer is settled, and
        // the one a time-to-respond figure is measured to.
        data: { status, decidedAt: offer.decidedAt ?? new Date() },
      });

      // Only when there is a candidate to move, and only when the move is
      // real — an offer accepted by someone already marked Hired needs no
      // second event.
      if (candidate && candidate.stage !== nextStage) {
        await tx.candidate.update({
          where: { id: candidate.id },
          data: { stage: nextStage, lastActivity: new Date() },
        });
        await tx.candidateStageEvent.create({
          data: {
            candidateId: candidate.id,
            fromStage: candidate.stage,
            toStage: nextStage,
            // No `authorId`: the candidate is a `User` but not a member of
            // the company whose history this is, same reasoning as a
            // withdrawal.
            authorName: `${responder.name} (${accepted ? 'accepted offer' : 'declined offer'})`,
            reason: accepted ? undefined : 'DeclinedOffer',
          },
        });
      }

      return result;
    });

    if (candidate) {
      await this.notifyOfferResponse(candidate, accepted);
      // The candidate's own confirmation. They have just made a decision
      // worth marking, and without this the only acknowledgement was the
      // button changing state.
      if (accepted) {
        await this.notifications.notify({
          userId,
          companyId: candidate.companyId,
          kind: 'STAGE_CHANGED',
          title: `Congratulations — welcome to ${candidate.company.companyName}`,
          body: `You have accepted the offer for ${candidate.role}. ${candidate.company.companyName} will be in touch shortly about your start date and onboarding.`,
          link: '/portal/applications',
        });
      }
    }
    return updated;
  }

  /**
   * Tells the hiring team. Accepting an offer was silent on the employer
   * side, so the single most important moment in a hire arrived as a row
   * quietly changing colour on a screen nobody was looking at.
   *
   * Emails the company's admins — staff have no in-app notification
   * surface, and inventing one for this is a bigger change than the
   * problem. Never throws: the candidate's answer is recorded either way.
   */
  private async notifyOfferResponse(
    candidate: { id: string; name: string; role: string; email: string; companyId: string },
    accepted: boolean,
  ): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: {
          companyId: candidate.companyId,
          type: 'STAFF',
          staffRole: 'ADMIN',
          status: 'Active',
        },
        select: { email: true, name: true },
      });

      const verb = accepted ? 'accepted' : 'declined';
      const body = accepted
        ? `${candidate.name} has accepted your offer for ${candidate.role}. They have been moved to Hired — start their onboarding when you are ready.`
        : `${candidate.name} has declined your offer for ${candidate.role}. They have been moved to Rejected, recorded as a declined offer.`;

      for (const admin of admins) {
        await this.notifications.emailOnly({
          to: admin.email,
          name: admin.name,
          kind: 'STAGE_CHANGED',
          title: `${candidate.name} ${verb} your offer`,
          body,
          link: '/admin/candidates',
          // Replies go to the candidate: the first thing a team does on
          // hearing yes is write to the person to agree a start date.
          replyTo: candidate.email,
        });
      }
    } catch (error) {
      this.logger.error(
        `Could not tell the team that ${candidate.name} responded to an offer: ${String(error)}`,
      );
    }
  }

  /** `resumeUrl` is resolved fresh on every read via a presigned GET — never
   * stored as a URL, since a presigned one eventually expires. Null when no
   * résumé has been uploaded, or when R2 isn't configured (dev default).
   * Shares its projection with `CandidatesService.getProfile` — see
   * `toProfileSummary`'s own comment. */
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return { name: user.name, email: user.email, ...(await toProfileSummary(user, this.storage)) };
  }

  /** Returns the same safe shape `getProfile` does — the raw `User` row
   * carries `passwordHash`/`tokenVersion`/token hashes, which must never
   * leak over HTTP (same discipline `jobSummary` above already established
   * for `Job`; re-caught here in review the first time it mattered for a
   * mutation rather than a read). */
  async updateProfile(userId: string, dto: UpdateProfileDto) {
    // A storage key is only accepted if it's one this API issued to *this*
    // user (`getResumeUploadUrl`/`getAvatarUploadUrl` namespace every key by
    // user id). Without this, a caller who learned another user's key could
    // save it here and `getProfile` would hand back a download URL to it.
    this.assertOwnKey(dto.resumeKey, `resumes/${userId}/`);
    this.assertOwnKey(dto.avatarKey, `avatars/${userId}/`);

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        phone: dto.phone,
        location: dto.location,
        headline: dto.headline,
        workAuthorization: dto.workAuthorization,
        position: dto.position,
        expectedSalary: dto.expectedSalary,
        expectedSalaryCurrency: dto.expectedSalaryCurrency,
        skills: dto.skills,
        links: dto.links?.map((link) => ({ label: link.label, url: link.url })),
        resumeKey: dto.resumeKey,
        resumeFileName: dto.resumeFileName,
        avatarKey: dto.avatarKey,
      },
    });
    return this.getProfile(userId);
  }

  private assertOwnKey(key: string | null | undefined, prefix: string) {
    if (key && !key.startsWith(prefix)) {
      throw new BadRequestException('That file does not belong to this account.');
    }
  }

  /** Same direct-to-R2 flow as the résumé, but the byte size is signed into
   * the URL so R2 itself rejects anything larger than the DTO allowed. */
  async getAvatarUploadUrl(userId: string, fileName: string, contentType: string, contentLength: number) {
    const extension = fileName.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').slice(0, 5) || 'img';
    const key = `avatars/${userId}/${randomUUID()}.${extension}`;
    const uploadUrl = await this.storage.getUploadUrl(key, contentType, contentLength);
    return { uploadUrl, key };
  }

  /** Generates the object key the FE will `PUT` the raw file to directly —
   * `PortalController` never sees the file itself, only this URL request and
   * the later `PATCH /portal/profile` that finalizes it. The type and byte
   * size the DTO allowed are signed into the URL, so R2 rejects anything
   * else; this API gets no second chance to check the bytes. */
  async getResumeUploadUrl(
    userId: string,
    fileName: string,
    contentType: string,
    contentLength: number,
  ) {
    const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
    if (!(RESUME_EXTENSIONS as readonly string[]).includes(extension)) {
      throw new BadRequestException('Résumé must be a .pdf, .doc, or .docx file.');
    }
    const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    const key = `resumes/${userId}/${randomUUID()}-${sanitizedFileName}`;
    const uploadUrl = await this.storage.getUploadUrl(key, contentType, contentLength);
    return { uploadUrl, key };
  }

  getPreferences(userId: string) {
    return this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: preferencesSelect });
  }

  async updatePreferences(userId: string, dto: UpdatePreferencesDto) {
    const clean = (values?: string[]) =>
      values === undefined
        ? undefined
        : Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        preferredRoles: clean(dto.preferredRoles),
        preferredCategories: clean(dto.preferredCategories),
        preferredLocations: clean(dto.preferredLocations),
        preferredEmploymentTypes: dto.preferredEmploymentTypes,
        preferredWorkModes: dto.preferredWorkModes,
      },
      select: preferencesSelect,
    });
  }

  getSettings(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { emailNotifications: true },
    });
  }

  updateSettings(userId: string, dto: UpdateSettingsDto) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { emailNotifications: dto.emailNotifications },
      select: { emailNotifications: true },
    });
  }

  /**
   * Open jobs ranked against the candidate's preferences and profile
   * position, each with a match percentage and the reasons it matched. Jobs
   * already applied to are left out — they're on the Applications page.
   * `hasPreferences` lets the UI tell "nothing matches" apart from "tell us
   * what you want"; `matchedBy` says whether Gemini or the local fallback
   * judged the role fit.
   *
   * No database pre-filter on title any more: a substring `WHERE` is exactly
   * what missed "Senior Frontend Developer" for someone who typed
   * "Frontend Develper". The newest `RECOMMENDATION_POOL` open jobs are
   * scored instead, which bounds the work (and the AI prompt) either way.
   */
  async recommendedJobs(userId: string, page: number, pageSize: number) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { ...preferencesSelect, headline: true, position: true },
    });
    const prefs: JobPreferences = user;
    const configured = hasPreferences(prefs);
    const { roles, fromHeadline } = targetRoles(prefs);
    // Someone who named a role or position wants that kind of job: an
    // unrelated title isn't a match however well the location or contract
    // fits (logistics alone could otherwise reach ~58%). The headline is
    // softer evidence, so it only ever adds to a score.
    const requireRole = roles.length > 0 && !fromHeadline;
    if (!configured && roles.length === 0) {
      return { hasPreferences: false, matchedBy: null, total: 0, page, pageSize, matches: [], jobs: [] };
    }

    const applied = await this.prisma.candidate.findMany({
      where: { userId, jobId: { not: null } },
      select: { jobId: true },
    });

    const pool = await this.prisma.job.findMany({
      where: { status: 'Open', id: { notIn: applied.map((row) => row.jobId!) } },
      select: publicJobSelect,
      orderBy: { postedAt: 'desc' },
      take: RECOMMENDATION_POOL,
    });

    const { byTitle, source } = await this.roleMatcher.match(
      roles,
      pool.map((row) => row.title),
    );

    // Scored and sorted in full, then paged in memory — the pool is bounded
    // (and the role verdicts cached), so every page sees the same ranking.
    const ranked = pool
      .map((row) => scoreJob(toPublicJob(row), prefs, byTitle.get(row.title)))
      .filter(
        (scored) =>
          scored.percent >= MIN_MATCH_PERCENT && (!requireRole || byTitle.has(scored.job.title)),
      )
      .sort((a, b) => b.percent - a.percent || b.job.postedAt.getTime() - a.job.postedAt.getTime());

    const jobs = ranked
      .slice((page - 1) * pageSize, page * pageSize)
      .map(({ job, percent, reasons }) => ({ ...job, matchScore: percent, matchReasons: reasons }));
    const matches = ranked.map(({ job, percent, reasons }) => ({
      id: job.id,
      matchScore: percent,
      matchReasons: reasons,
    }));

    return { hasPreferences: configured, matchedBy: source, total: ranked.length, page, pageSize, matches, jobs };
  }
}
