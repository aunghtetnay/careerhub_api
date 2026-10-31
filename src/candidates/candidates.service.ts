import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Candidate, CandidateStageEvent } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { StorageService } from '../storage/storage.service.js';
import { toProfileSummary, type ProfileSummary } from '../users/profile-summary.js';
import type { CreateCandidateDto } from './dto/create-candidate.dto.js';
import type { QueryCandidatesDto } from './dto/query-candidates.dto.js';
import type { UpdateCandidateDto } from './dto/update-candidate.dto.js';
import type { BulkUpdateCandidatesDto } from './dto/bulk-update-candidates.dto.js';
import { interviewerCandidateScope } from '../auth/interviewer-scope.js';

export type BulkResult = {
  /** Candidates whose stage actually changed. */
  moved: number;
  /** Found and in scope, but already in the target stage. */
  unchanged: number;
  /** Unknown id, or another company's — deliberately not distinguished. */
  notFound: string[];
};

export type CandidateListItem = Candidate & {
  /** When this candidate entered their current stage. */
  stageSince: Date | null;
};

export type StageHistoryEntry = {
  id: string;
  fromStage: Candidate['stage'] | null;
  toStage: Candidate['stage'];
  authorName: string;
  reason: CandidateStageEvent['reason'];
  note: string | null;
  createdAt: Date;
  /** How long this stage lasted; for the current stage, how long so far. */
  durationMs: number;
  current: boolean;
};

@Injectable()
export class CandidatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Carries `stageSince` — when the candidate entered the stage they are in
   * now — so the board can age every card from one request instead of one
   * per candidate. Null only for rows predating stage history, which the
   * migration backfilled, so in practice never.
   */
  async list(user: AuthenticatedUser, query: QueryCandidatesDto): Promise<CandidateListItem[]> {
    const companyId = this.resolveCompanyId(user, query.companyId);
    const rows = await this.prisma.candidate.findMany({
      where: {
        companyId,
        ...(query.stage ? { stage: query.stage } : {}),
        ...(query.jobId ? { jobId: query.jobId } : {}),
        ...interviewerCandidateScope(user),
      },
      orderBy: { lastActivity: 'desc' },
      include: {
        // Just the newest event per row — the one that put them where they
        // are. Prisma issues this as a single extra query, not one per
        // candidate.
        stageEvents: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
    });

    return rows.map(({ stageEvents, ...candidate }) => ({
      ...candidate,
      stageSince: stageEvents[0]?.createdAt ?? null,
    }));
  }

  async findOne(user: AuthenticatedUser, id: string, companyIdParam?: string): Promise<Candidate> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    // Every other read here funnels through `findOne`, so scoping it once
    // covers the drawer, the notes, the profile and the stage history too.
    // 404 rather than 403, so an out-of-scope id cannot be used to confirm
    // that a candidate exists.
    const candidate = await this.prisma.candidate.findFirst({
      where: { id, companyId, ...interviewerCandidateScope(user) },
    });
    if (!candidate) throw new NotFoundException('Candidate not found.');
    return candidate;
  }

  async create(user: AuthenticatedUser, dto: CreateCandidateDto): Promise<Candidate> {
    // `@RequireType('STAFF')` on the controller guarantees `companyId` is set
    // — never a body field, same rule `JobsService.create` already follows.
    // Every new application starts at `Applied` with no rating, same as the
    // FE mock's `addCandidate` — neither is client-settable at creation.
    const author = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.sub },
      select: { name: true },
    });

    // The opening event, so "time in Applied" is measurable from the moment
    // the candidate existed rather than from their first move.
    return this.prisma.candidate.create({
      data: {
        companyId: user.companyId!,
        name: dto.name,
        email: dto.email,
        role: dto.role,
        department: dto.department,
        source: dto.source,
        owner: dto.owner,
        skills: dto.skills ?? [],
        stageEvents: {
          create: { fromStage: null, toStage: 'Applied', authorId: user.sub, authorName: author.name },
        },
      },
    });
  }

  /** Always touches `lastActivity`, regardless of which fields changed — this
   * is what lets the FE's "advance stage"/"reject" actions be thin wrappers
   * over this one generic update instead of needing their own endpoints,
   * same as `close` is just a `PATCH { status: 'Closed' }` on `Job`. */
  async update(user: AuthenticatedUser, id: string, dto: UpdateCandidateDto): Promise<Candidate> {
    const candidate = await this.findOne(user, id);
    const movingStage = dto.stage !== undefined && dto.stage !== candidate.stage;

    // Refused rather than dropped: a recruiter who typed a reason and got a
    // 200 back would reasonably believe it was filed somewhere.
    if ((dto.reason || dto.reasonNote) && !movingStage) {
      throw new BadRequestException('A reason can only be given with a stage change.');
    }

    // Read before the transaction: it is a plain lookup, and holding a
    // transaction open across it buys nothing.
    const author = movingStage
      ? await this.prisma.user.findUniqueOrThrow({
          where: { id: user.sub },
          select: { name: true },
        })
      : null;

    // One transaction, so a recorded move and the history of it can never
    // disagree — the whole point of the table is that it is complete.
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.candidate.update({
        where: { id: candidate.id },
        data: {
          name: dto.name,
          email: dto.email,
          role: dto.role,
          department: dto.department,
          stage: dto.stage,
          source: dto.source,
          rating: dto.rating,
          owner: dto.owner,
          skills: dto.skills,
          lastActivity: new Date(),
        },
      });

      if (movingStage) {
        await tx.candidateStageEvent.create({
          data: {
            candidateId: candidate.id,
            fromStage: candidate.stage,
            toStage: next.stage,
            authorId: user.sub,
            authorName: author!.name,
            reason: dto.reason,
            note: dto.reasonNote,
          },
        });
      }

      return next;
    });

    // Stage is the only field here the candidate sees. A rating or owner
    // change is internal and stays silent.
    if (movingStage) {
      await this.notifications.notify(this.stageChangeMessage(updated, updated.stage));
    }

    return updated;
  }

  /**
   * Move or reassign a batch in one go — screening is done fifty applicants
   * at a time, and moving each row by hand was the only option before this.
   *
   * Reports what happened rather than just succeeding: `notFound` covers ids
   * that don't exist *or* belong to another company (deliberately not
   * distinguished — saying which is which would leak that a row exists), and
   * `unchanged` covers candidates already in the target stage, which is not
   * an error, just nothing to do.
   */
  async bulkUpdate(user: AuthenticatedUser, dto: BulkUpdateCandidatesDto): Promise<BulkResult> {
    if (dto.stage === undefined && dto.owner === undefined) {
      throw new BadRequestException('Nothing to change — give a stage or an owner.');
    }
    if ((dto.reason || dto.reasonNote) && dto.stage === undefined) {
      throw new BadRequestException('A reason can only be given with a stage change.');
    }

    const companyId = this.resolveCompanyId(user, undefined);
    // Duplicated ids in the body would otherwise be counted twice.
    const ids = Array.from(new Set(dto.ids));

    const candidates = await this.prisma.candidate.findMany({
      where: { id: { in: ids }, companyId },
    });
    const found = new Set(candidates.map((candidate) => candidate.id));
    const notFound = ids.filter((id) => !found.has(id));

    const moving = dto.stage === undefined ? [] : candidates.filter((c) => c.stage !== dto.stage);
    const movingIds = new Set(moving.map((candidate) => candidate.id));

    const author = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.sub },
      select: { name: true },
    });

    // One transaction for the whole batch: a half-applied bulk move is worse
    // than a failed one, because nothing on screen would say which half.
    await this.prisma.$transaction(async (tx) => {
      await tx.candidate.updateMany({
        where: { id: { in: candidates.map((candidate) => candidate.id) } },
        data: {
          ...(dto.stage === undefined ? {} : { stage: dto.stage }),
          ...(dto.owner === undefined ? {} : { owner: dto.owner }),
          lastActivity: new Date(),
        },
      });

      if (moving.length > 0) {
        await tx.candidateStageEvent.createMany({
          data: moving.map((candidate) => ({
            candidateId: candidate.id,
            fromStage: candidate.stage,
            toStage: dto.stage!,
            authorId: user.sub,
            authorName: author.name,
            reason: dto.reason,
            note: dto.reasonNote,
          })),
        });
      }
    });

    // After the transaction, and never inside it: a slow mail provider must
    // not hold a write lock open, and `notify` swallows its own failures so
    // a bounced email cannot undo a move that already happened.
    if (moving.length > 0) {
      await this.notifyStageChange(moving, dto.stage!);
    }

    return {
      moved: movingIds.size,
      // Found and in scope, but nothing to move — an owner-only change lands
      // here too, which is honest: no stage moved.
      unchanged: candidates.length - movingIds.size,
      notFound,
    };
  }

  /** Shared by the single update and the bulk one, so a candidate can never
   * tell which way they were moved. The rejection wording deliberately says
   * nothing about *why* — the recruiter's reason is internal, and a fixed
   * list of reasons is not something to send a person verbatim. */
  private stageChangeMessage(candidate: Candidate, stage: Candidate['stage']) {
    // Being hired is not "your application moved to Hired". It is the best
    // news this product ever delivers, and it was arriving in the same flat
    // sentence as every other stage change.
    if (stage === 'Hired') {
      return {
        userId: candidate.userId,
        companyId: candidate.companyId,
        kind: 'STAGE_CHANGED' as const,
        title: `Congratulations — you got the ${candidate.role} role`,
        body: `${candidate.role}: the team would like to welcome you aboard. They will be in touch shortly with your start date and what happens next.`,
        link: '/portal/applications',
      };
    }

    const rejected = stage === 'Rejected';
    return {
      userId: candidate.userId,
      companyId: candidate.companyId,
      kind: 'STAGE_CHANGED' as const,
      // The Offer stage is the one move the candidate should not be emailed
      // about: the offer itself follows seconds later and says something
      // they can act on, where "moved to Offer" asks them to open the
      // portal and find nothing there yet. Two emails in the same second,
      // one of them useless. The in-app row is still written.
      inAppOnly: stage === 'Offer',
      title: rejected
        ? `Update on your ${candidate.role} application`
        : `Your ${candidate.role} application moved to ${stage}`,
      body: rejected
        ? `${candidate.role}: the team has decided not to move forward with this application. Your other applications are unaffected.`
        : `${candidate.role}: your application is now at the ${stage} stage.`,
      link: '/portal/applications',
    };
  }

  /** Bounded concurrency rather than `Promise.all` over the whole batch:
   * 200 simultaneous sends is a good way to get rate-limited by the mail
   * provider, and 200 sequential ones would keep the request open for a
   * minute. */
  private async notifyStageChange(candidates: Candidate[], stage: Candidate['stage']) {
    const BATCH = 10;
    for (let index = 0; index < candidates.length; index += BATCH) {
      await Promise.all(
        candidates
          .slice(index, index + BATCH)
          .map((candidate) => this.notifications.notify(this.stageChangeMessage(candidate, stage))),
      );
    }
  }

  /**
   * The candidate's stage history, oldest first, with how long each stage
   * lasted. The last entry's `durationMs` runs to now, which is the number
   * the board actually cares about — "this one has been in Screening for
   * twelve days" is the question a recruiter opens the drawer to answer.
   */
  async listStageHistory(
    user: AuthenticatedUser,
    id: string,
    companyIdParam?: string,
  ): Promise<StageHistoryEntry[]> {
    const candidate = await this.findOne(user, id, companyIdParam);
    const events = await this.prisma.candidateStageEvent.findMany({
      where: { candidateId: candidate.id },
      orderBy: { createdAt: 'asc' },
    });

    const now = Date.now();
    return events.map((event, index) => {
      // Each stage lasts until the next move, or until now for the stage
      // the candidate is sitting in.
      const until = events[index + 1]?.createdAt.getTime() ?? now;
      return {
        id: event.id,
        fromStage: event.fromStage,
        toStage: event.toStage,
        authorName: event.authorName,
        reason: event.reason,
        note: event.note,
        createdAt: event.createdAt,
        durationMs: until - event.createdAt.getTime(),
        current: index === events.length - 1,
      };
    });
  }

  /** Null for an HR-added candidate (no linked portal account) — not an
   * error, just nothing to show in the drawer's "Profile & résumé" section.
   * Shares its projection with `PortalService.getProfile` — see
   * `toProfileSummary`'s own comment. */
  async getProfile(
    user: AuthenticatedUser,
    id: string,
    companyIdParam?: string,
  ): Promise<ProfileSummary | null> {
    const candidate = await this.findOne(user, id, companyIdParam);
    if (!candidate.userId) return null;

    const applicant = await this.prisma.user.findUnique({
      where: { id: candidate.userId },
      select: {
        phone: true,
        location: true,
        headline: true,
        workAuthorization: true,
        position: true,
        expectedSalary: true,
        expectedSalaryCurrency: true,
        skills: true,
        links: true,
        resumeKey: true,
        avatarKey: true,
        resumeFileName: true,
      },
    });
    if (!applicant) return null;

    return toProfileSummary(applicant, this.storage);
  }

  /** The CV sent with this specific application (`PortalService.applyToJob`
   * snapshots it), resolved to a fresh presigned URL. Null for an HR-added
   * candidate, or one who applied with no CV at all. Distinct from the
   * profile's own `resumeUrl`, which is whatever the candidate has uploaded
   * most recently. */
  async getApplicationResume(
    user: AuthenticatedUser,
    id: string,
    companyIdParam?: string,
  ): Promise<{ fileName: string | null; url: string | null } | null> {
    const candidate = await this.findOne(user, id, companyIdParam);
    if (!candidate.resumeKey) return null;
    return {
      fileName: candidate.resumeFileName,
      url: await this.storage.getDownloadUrl(candidate.resumeKey),
    };
  }

  /** `STAFF` is always forced to their own company — a client can never
   * widen its own scope by passing a different `companyId`. A
   * `PLATFORM_OPERATOR` has no company of its own, so one is required. */
  private resolveCompanyId(user: AuthenticatedUser, queryCompanyId?: string): string {
    if (user.type === 'STAFF') return user.companyId!;
    if (!queryCompanyId) {
      throw new BadRequestException('companyId query parameter is required.');
    }
    return queryCompanyId;
  }
}
