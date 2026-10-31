import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Candidate, Interview, InterviewMode, InterviewType, NotificationKind } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { CreateInterviewDto } from './dto/create-interview.dto.js';
import type { QueryInterviewsDto } from './dto/query-interviews.dto.js';
import type { UpdateInterviewDto } from './dto/update-interview.dto.js';
import { interviewerInterviewScope } from '../auth/interviewer-scope.js';
import { buildInterviewInvite } from './calendar-invite.js';
import type { MailAttachment } from '../mail/mail.service.js';
import { ConfigService } from '@nestjs/config';

// Prisma Client returns the schema identifier, not the `@map`'d label (the
// enum-wire-format gotcha every FE `api.ts` already works around at its own
// boundary) — mail is a second, independent boundary that needs the same
// translation, server-side this time.
const TYPE_LABELS: Record<InterviewType, string> = {
  PHONE_SCREEN: 'Phone screen',
  TECHNICAL: 'Technical',
  SYSTEM_DESIGN: 'System design',
  CULTURE_FIT: 'Culture fit',
  FINAL_ROUND: 'Final round',
};

const MODE_LABELS: Record<InterviewMode, string> = {
  VIDEO: 'Video',
  ON_SITE: 'On-site',
  PHONE: 'Phone',
};

// Pinned to UTC with the zone spelled out: an email has no browser to
// localise it, and the API container runs in UTC anyway, so a zone-less
// format would show UTC while reading as if it were the candidate's own time.
/**
 * Explicit fields, not `dateStyle`/`timeStyle` — Intl rejects those
 * alongside `timeZoneName`.
 *
 * Built per company rather than once at module load, because it used to be
 * pinned to UTC: a 10:00 interview in Yangon reached the candidate's inbox
 * as "3:30 AM UTC", which they then had to convert by hand — and misreading
 * it means missing the interview. The zone name is kept in the output so
 * the time is never ambiguous.
 *
 * Falls back to UTC only if a company somehow holds an invalid zone; an
 * exception here would take down the whole notification.
 */
function formatInZone(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
      timeZoneName: 'short',
    }).format(date);
  }
}

const PORTAL_INTERVIEWS = '/portal/interviews';

type CandidateWithCompanyName = Candidate & {
  company: { companyName: string; timeZone: string };
};

type InterviewEvent = 'proposed' | 'scheduled' | 'rescheduled' | 'cancelled' | 'reminder';

const EVENT_KINDS: Record<InterviewEvent, NotificationKind> = {
  proposed: 'INTERVIEW_SLOTS_PROPOSED',
  scheduled: 'INTERVIEW_SCHEDULED',
  rescheduled: 'INTERVIEW_RESCHEDULED',
  cancelled: 'INTERVIEW_CANCELLED',
  // Deliberately the same kind as the original: it is the same event, said
  // again closer to the time, and a separate notification kind would mean
  // a candidate who muted interview emails still got these.
  reminder: 'INTERVIEW_SCHEDULED',
};

@Injectable()
export class InterviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  async list(user: AuthenticatedUser, query: QueryInterviewsDto): Promise<Interview[]> {
    const companyId = this.resolveCompanyId(user, query.companyId);
    return this.prisma.interview.findMany({
      where: {
        companyId,
        ...(query.status ? { status: query.status } : {}),
        ...interviewerInterviewScope(user),
      },
      orderBy: { scheduledAt: 'asc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string, companyIdParam?: string): Promise<Interview> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    // 404, not 403: an interviewer who is not on this panel should not be
    // able to confirm the round exists.
    const interview = await this.prisma.interview.findFirst({
      where: { id, companyId, ...interviewerInterviewScope(user) },
    });
    if (!interview) throw new NotFoundException('Interview not found.');
    return interview;
  }

  async create(user: AuthenticatedUser, dto: CreateInterviewDto): Promise<Interview> {
    // `@RequireType('STAFF')` guarantees `companyId` is set — never a body
    // field, same rule `JobsService.create`/`CandidatesService.create`
    // already follow. Every new round starts with no scorecards in, same as
    // the FE mock's `addInterview`.
    const companyId = user.companyId!;
    this.assertJoinDetails(dto.mode, dto.meetingLink, dto.location);

    let candidate: CandidateWithCompanyName | null = null;
    if (dto.candidateId) {
      candidate = await this.prisma.candidate.findFirst({
        where: { id: dto.candidateId, companyId },
        include: { company: { select: { companyName: true, timeZone: true } } },
      });
      if (!candidate) throw new BadRequestException('candidateId does not belong to this company.');
    }

    // Exactly one of `scheduledAt`/`proposedSlots` — see `CreateInterviewDto`'s
    // own comment on why this can't be expressed as class-validator rules.
    if (dto.proposedSlots?.length) {
      if (!dto.candidateId) {
        throw new BadRequestException('candidateId is required to propose times to a candidate.');
      }
      if (dto.scheduledAt) {
        throw new BadRequestException('Provide either scheduledAt or proposedSlots, not both.');
      }
      const slots = dto.proposedSlots.map((slot) => new Date(slot)).sort((a, b) => a.getTime() - b.getTime());
      const interview = await this.prisma.interview.create({
        data: {
          companyId,
          candidateName: dto.candidateName,
          role: dto.role,
          type: dto.type,
          mode: dto.mode,
          status: 'NEEDS_SCHEDULING',
          // Provisional — the earliest offered option, overwritten once the
          // candidate confirms one via `PATCH /portal/interviews/:id/schedule`.
          scheduledAt: slots[0],
          proposedSlots: slots,
          durationMins: dto.durationMins,
          panel: dto.panel,
          panelUserIds: await this.resolvePanel(companyId, dto.panel),
          meetingLink: dto.meetingLink,
          location: dto.location,
          candidateId: dto.candidateId,
        },
      });
      if (candidate) await this.announce(interview, candidate, 'proposed');
      return interview;
    }

    if (!dto.scheduledAt) {
      throw new BadRequestException('scheduledAt is required unless proposedSlots is given.');
    }

    const interview = await this.prisma.interview.create({
      data: {
        companyId,
        candidateName: dto.candidateName,
        role: dto.role,
        type: dto.type,
        mode: dto.mode,
        scheduledAt: new Date(dto.scheduledAt),
        durationMins: dto.durationMins,
        panel: dto.panel,
        panelUserIds: await this.resolvePanel(companyId, dto.panel),
        meetingLink: dto.meetingLink,
        location: dto.location,
        candidateId: dto.candidateId,
      },
    });
    if (candidate) await this.announce(interview, candidate, 'scheduled');
    return interview;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateInterviewDto): Promise<Interview> {
    const existing = await this.findOne(user, id);
    this.assertJoinDetails(
      dto.mode ?? existing.mode,
      dto.meetingLink ?? existing.meetingLink,
      dto.location ?? existing.location,
    );
    const interview = await this.prisma.interview.update({
      where: { id: existing.id },
      data: {
        candidateName: dto.candidateName,
        role: dto.role,
        type: dto.type,
        status: dto.status,
        mode: dto.mode,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        // A moved interview needs its own reminder, so clearing this
        // re-arms the daily job for the new slot.
        ...(dto.scheduledAt ? { reminderSentAt: null } : {}),
        durationMins: dto.durationMins,
        panel: dto.panel,
        meetingLink: dto.meetingLink,
        location: dto.location,
        // Re-resolved whenever the panel changes, or removing someone would
        // leave them able to see the candidate.
        ...(dto.panel ? { panelUserIds: await this.resolvePanel(existing.companyId, dto.panel) } : {}),
        scorecardsSubmitted: dto.scorecardsSubmitted,
        candidateId: dto.candidateId,
      },
    });

    // Only the two changes a candidate actually needs to act on, judged by
    // what really changed on the row — not by which fields the PATCH named.
    // A panel edit or a scorecard count is internal and stays silent, and so
    // does a `scheduledAt` resent unchanged.
    const justCancelled = interview.status === 'CANCELLED' && existing.status !== 'CANCELLED';
    const movedSlot =
      interview.status !== 'CANCELLED' &&
      interview.scheduledAt.getTime() !== existing.scheduledAt.getTime();

    if ((justCancelled || movedSlot) && interview.candidateId) {
      const candidate = await this.prisma.candidate.findFirst({
        where: { id: interview.candidateId },
        include: { company: { select: { companyName: true, timeZone: true } } },
      });
      if (candidate) {
        await this.announce(
          interview,
          candidate,
          justCancelled ? 'cancelled' : 'rescheduled',
          existing.scheduledAt,
        );
      }
    }

    return interview;
  }

  /**
   * Exactly one email per event, whoever the candidate is. A self-applied
   * candidate has a portal login, so `notify()` writes the in-app row and
   * emails their account; an HR-added one has only the email on their
   * `Candidate` row, so they get the same email without the row. Both
   * paths never throw — the interview write has already succeeded.
   */
  /**
   * The day-before reminder, sent by `InterviewsScheduler`.
   *
   * Reuses `announce` so the reminder carries the same joining details and
   * the same `.ics` as the original invite — a reminder that says only
   * "you have an interview tomorrow" sends the candidate hunting for the
   * first email, which is the thing it exists to prevent.
   */
  async sendReminder(id: string): Promise<void> {
    const interview = await this.prisma.interview.findUnique({ where: { id } });
    if (!interview?.candidateId) return;

    const candidate = await this.prisma.candidate.findUnique({
      where: { id: interview.candidateId },
      include: { company: { select: { companyName: true, timeZone: true } } },
    });
    if (!candidate) return;

    await this.announce(interview, candidate, 'reminder');
  }

  /** The "where" sentence, or nothing when there is nothing to say (a phone
   * round the company will place itself). Leading space so it appends
   * cleanly to a sentence. */
  private joinLine(interview: Interview): string {
    if (interview.meetingLink) return ` Join here: ${interview.meetingLink}`;
    if (interview.location) return ` Where: ${interview.location}`;
    if (interview.mode === 'PHONE') return ' We will call you on the number in your profile.';
    return '';
  }

  /**
   * A video round needs a link and an on-site round needs an address, or
   * the invite tells the candidate when to show up and not where.
   *
   * `PHONE` is deliberately not required: the default arrangement is that
   * the company calls the number already on the candidate's profile, and
   * forcing a line of text to say so would be a field people type "n/a"
   * into.
   *
   * Checked against the mode that will be in force after the patch, not the
   * one this request happens to carry — switching an existing on-site round
   * to video must require a link even though the request only named `mode`.
   */
  private assertJoinDetails(
    mode: InterviewMode,
    meetingLink: string | null | undefined,
    location: string | null | undefined,
  ): void {
    if (mode === 'VIDEO' && !meetingLink?.trim()) {
      throw new BadRequestException('A video interview needs a meeting link.');
    }
    if (mode === 'ON_SITE' && !location?.trim()) {
      throw new BadRequestException('An on-site interview needs an address.');
    }
  }

  /**
   * Turns the panel's display names into real accounts. The scheduling form
   * picks from the company's own team, so in practice every name resolves;
   * anything that does not simply contributes no id, which fails closed —
   * an unresolved name grants no access rather than granting it to whoever
   * happens to share it.
   *
   * Matched case-insensitively but exactly, not fuzzily: this decides who
   * can read a candidate's file, and a near-match is not a match.
   */
  private async resolvePanel(companyId: string, panel: string[]): Promise<string[]> {
    if (panel.length === 0) return [];
    const members = await this.prisma.user.findMany({
      where: {
        companyId,
        type: 'STAFF',
        OR: panel.map((name) => ({ name: { equals: name, mode: 'insensitive' as const } })),
      },
      select: { id: true },
    });
    return members.map((member) => member.id);
  }

  private async announce(
    interview: Interview,
    candidate: CandidateWithCompanyName,
    event: InterviewEvent,
    previousScheduledAt?: Date,
  ): Promise<void> {
    const { title, body } = this.describe(interview, candidate, event, previousScheduledAt);
    const kind = EVENT_KINDS[event];
    const attachments = this.calendarAttachment(interview, candidate, event, body);

    if (candidate.userId) {
      await this.notifications.notify({
        userId: candidate.userId,
        companyId: candidate.companyId,
        kind,
        title,
        body,
        link: PORTAL_INTERVIEWS,
        attachments,
      });
    } else {
      await this.notifications.emailOnly({
        to: candidate.email,
        name: candidate.name,
        companyId: candidate.companyId,
        kind,
        title,
        body,
        link: PORTAL_INTERVIEWS,
        attachments,
      });
    }
  }

  /**
   * The `.ics` that puts the round in the candidate's calendar.
   *
   * Nothing is attached for `proposed`: there is no agreed time yet, and an
   * invite for a slot the candidate has not chosen would put a meeting in
   * their calendar that may never happen. They get one the moment they pick
   * a slot, which comes back through here as `scheduled`.
   *
   * `SEQUENCE` is the interview's own timestamp in seconds. It only has to
   * increase between sends for the same event, and any write that triggers
   * a new announcement has necessarily moved the clock — a stored counter
   * would be one more thing to keep in sync for no gain.
   */
  private calendarAttachment(
    interview: Interview,
    candidate: CandidateWithCompanyName,
    event: InterviewEvent,
    description: string,
  ): MailAttachment[] | undefined {
    if (event === 'proposed') return undefined;

    const invite = buildInterviewInvite({
      interview,
      companyName: candidate.company.companyName,
      candidateName: candidate.name,
      candidateEmail: candidate.email,
      // The company's own support address is not always set, and an invite
      // from an unroutable organizer is worse than one from the sender the
      // mail already came from.
      organizerEmail: this.config.get<string>('MAIL_REPLY_TO') ?? 'no-reply@careerhub',
      method: event === 'cancelled' ? 'CANCEL' : 'REQUEST',
      sequence: Math.floor(interview.scheduledAt.getTime() / 1000),
      description,
    });
    return [invite];
  }

  private describe(
    interview: Interview,
    candidate: CandidateWithCompanyName,
    event: InterviewEvent,
    previousScheduledAt?: Date,
  ): { title: string; body: string } {
    const company = candidate.company.companyName;
    const zone = candidate.company.timeZone;
    const typeLabel = TYPE_LABELS[interview.type];
    const details = `${MODE_LABELS[interview.mode]}, about ${interview.durationMins} min`;
    const what = `Your ${typeLabel} interview for the ${interview.role} role at ${company}`;
    // The whole point of the email. Appended to the body rather than left
    // for a follow-up message: an invite that says when but not where is
    // how people miss interviews they meant to attend.
    const join = this.joinLine(interview);
    const at = (date: Date) => formatInZone(date, zone);

    switch (event) {
      case 'proposed':
        return {
          title: `Pick a time for your ${interview.role} interview at ${company}`,
          body: `${company} would like to schedule your ${typeLabel} interview for the ${interview.role} role (${details}). ${interview.proposedSlots.length} times have been proposed — open your portal to confirm the one that suits you.`,
        };
      case 'scheduled':
        return {
          title: `Your ${interview.role} interview at ${company} is scheduled`,
          body: `${what} is scheduled for ${at(interview.scheduledAt)} (${details}).${join}`,
        };
      case 'rescheduled':
        return {
          title: `Your ${interview.role} interview at ${company} has been rescheduled`,
          body: `${what} has been rescheduled to ${at(interview.scheduledAt)} (${details}).${join}`,
        };
      case 'reminder':
        return {
          title: `Reminder: your ${interview.role} interview at ${company} is tomorrow`,
          body: `${what} is tomorrow, ${at(interview.scheduledAt)} (${details}).${join}`,
        };
      case 'cancelled':
        return {
          title: `Your ${interview.role} interview at ${company} has been cancelled`,
          body: `${what}, scheduled for ${at(previousScheduledAt ?? interview.scheduledAt)}, has been cancelled. The team will be in touch if it is rearranged.`,
        };
    }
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
