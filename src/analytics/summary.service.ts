import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { QuerySummaryDto } from './dto/query-summary.dto.js';
import { resolvePeriod, type ResolvedPeriod } from './dto/period.dto.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A number beside the same number from the period before it. Returned as a
 * pair rather than as a percentage change: zero-to-three is not "infinite
 * growth", and only the caller knows how it wants to render that. */
export type Change = { current: number; previous: number };

export type AnalyticsSummary = {
  from: string;
  to: string;
  days: number;
  /** The comparison window, stated rather than implied — for an unfinished
   * period it is not the whole of the previous one, and a reader comparing
   * "this year" against "last year" deserves to see that it was measured
   * against the same elapsed span. */
  previousFrom: string;
  previousTo: string;
  scope: 'company' | 'platform';

  /** Candidates who entered in the window. */
  applied: Change;
  /** Candidates who *reached* an interview in the window, from the stage
   * trail — not candidates currently sitting at Interview. Someone
   * interviewed in March and rejected in April was still interviewed. */
  interviewed: Change;
  offersSent: Change;
  offersAccepted: Change;
  offersDeclined: Change;
  offersExpired: Change;
  offersWithdrawn: Change;
  hires: Change;
  rejections: Change;
  /** Companies that joined, platform scope only. */
  newCompanies?: Change;

  /** Accepted as a share of offers actually answered — declined counts,
   * expired and withdrawn do not. An offer nobody replied to says nothing
   * about whether the package was competitive, and counting it as a
   * rejection makes a slow candidate look like a lost one. `null` when
   * nothing was answered, rather than a 0% that reads as total failure. */
  acceptRatePct: { current: number | null; previous: number | null };
  /** How long candidates took to answer, for offers answered in the
   * window. `samples` because a median over two is not a metric. */
  timeToDecide: { medianDays: number; samples: number } | null;

  /**
   * Offers that reached the candidate before the app recorded *when* they
   * did, so they cannot appear in `offersSent` for any period.
   *
   * Surfaced rather than quietly omitted: this count only ever shrinks as a
   * share of the total, and a footnote saying "12 older offers aren't
   * counted" is the difference between a number a user can trust and one
   * they cannot reconcile against the offers list.
   */
  untimestampedOffers: number;
};

@Injectable()
export class SummaryService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(user: AuthenticatedUser, query: QuerySummaryDto): Promise<AnalyticsSummary> {
    const scope = this.resolveScope(user, query.companyId);
    const period = resolvePeriod(query);

    const [current, previous] = await Promise.all([
      this.window(scope.companyId, period.from, period.to),
      this.window(scope.companyId, period.previousFrom, period.previousTo),
    ]);

    const untimestampedOffers = await this.prisma.offer.count({
      where: {
        ...companyScope(scope.companyId),
        sentAt: null,
        // A draft has not been sent, so it is not missing anything.
        status: { notIn: ['DRAFT', 'PENDING_APPROVAL'] },
      },
    });

    return {
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      days: period.days,
      previousFrom: period.previousFrom.toISOString(),
      previousTo: period.previousTo.toISOString(),
      scope: scope.kind,

      applied: change(current.applied, previous.applied),
      interviewed: change(current.interviewed, previous.interviewed),
      offersSent: change(current.offersSent, previous.offersSent),
      offersAccepted: change(current.decided.ACCEPTED, previous.decided.ACCEPTED),
      offersDeclined: change(current.decided.DECLINED, previous.decided.DECLINED),
      offersExpired: change(current.decided.EXPIRED, previous.decided.EXPIRED),
      offersWithdrawn: change(current.decided.WITHDRAWN, previous.decided.WITHDRAWN),
      hires: change(current.hires, previous.hires),
      rejections: change(current.rejections, previous.rejections),
      ...(scope.kind === 'platform'
        ? { newCompanies: change(current.newCompanies, previous.newCompanies) }
        : {}),

      acceptRatePct: {
        current: acceptRate(current.decided),
        previous: acceptRate(previous.decided),
      },
      timeToDecide: current.decisionDays.length
        ? {
            medianDays: round1(median(current.decisionDays)),
            samples: current.decisionDays.length,
          }
        : null,

      untimestampedOffers,
    };
  }

  /**
   * Everything counted for one window.
   *
   * **Event-dated, not cohort-dated**, and that is the whole difference from
   * `pipelineReport`. The funnel asks "of the people who applied in this
   * window, how far did they get" and follows them past the end of it. This
   * asks "what happened in this window", so an offer sent in March to
   * someone who applied last year counts in March. Both are right; they are
   * different questions, and a screen showing both has to say which is
   * which or the two Offer numbers will not reconcile.
   */
  private async window(companyId: string | null, from: Date, to: Date) {
    const range = { gte: from, lt: to };
    const scope = companyScope(companyId);
    const eventScope: Prisma.CandidateStageEventWhereInput = companyId
      ? { candidate: { companyId } }
      : {};

    const [applied, interviewedRows, offersSent, decidedRows, hires, rejections, newCompanies, decided] =
      await Promise.all([
        this.prisma.candidate.count({ where: { ...scope, createdAt: range } }),

        // Distinct candidates, not events: a candidate sent back for a
        // second round has two `Interview` rows and is still one person
        // interviewed.
        this.prisma.candidateStageEvent.groupBy({
          by: ['candidateId'],
          where: { ...eventScope, toStage: 'Interview', createdAt: range },
        }),

        this.prisma.offer.count({ where: { ...scope, sentAt: range } }),

        this.prisma.offer.groupBy({
          by: ['status'],
          where: { ...scope, decidedAt: range },
          _count: { _all: true },
        }),

        this.prisma.hire.count({ where: { ...scope, createdAt: range } }),

        this.prisma.candidateStageEvent.count({
          where: { ...eventScope, toStage: 'Rejected', createdAt: range },
        }),

        companyId
          ? Promise.resolve(0)
          : this.prisma.company.count({ where: { createdAt: range } }),

        // Only what is needed for the median, and only for offers that have
        // both ends — one without a `sentAt` has no duration to measure.
        this.prisma.offer.findMany({
          where: { ...scope, decidedAt: range, sentAt: { not: null } },
          select: { sentAt: true, decidedAt: true },
        }),
      ]);

    const byStatus = { ACCEPTED: 0, DECLINED: 0, EXPIRED: 0, WITHDRAWN: 0 };
    for (const row of decidedRows) {
      if (row.status in byStatus) {
        byStatus[row.status as keyof typeof byStatus] = row._count._all;
      }
    }

    return {
      applied,
      interviewed: interviewedRows.length,
      offersSent,
      decided: byStatus,
      hires,
      rejections,
      newCompanies,
      decisionDays: decided.map(
        (offer) => (offer.decidedAt!.getTime() - offer.sentAt!.getTime()) / DAY_MS,
      ),
    };
  }

  /**
   * Unlike every other company-scoped read, a missing `companyId` is not an
   * error for an operator — it is the platform-wide question. A `STAFF`
   * caller never reaches the platform branch whatever they send.
   */
  private resolveScope(
    user: AuthenticatedUser,
    queryCompanyId?: string,
  ): { kind: 'company' | 'platform'; companyId: string | null } {
    if (user.type === 'STAFF') {
      if (!user.companyId) throw new ForbiddenException('No company on this account.');
      return { kind: 'company', companyId: user.companyId };
    }
    return queryCompanyId
      ? { kind: 'company', companyId: queryCompanyId }
      : { kind: 'platform', companyId: null };
  }
}

function companyScope(companyId: string | null) {
  return companyId ? { companyId } : {};
}

function change(current: number, previous: number): Change {
  return { current, previous };
}

function acceptRate(decided: { ACCEPTED: number; DECLINED: number }): number | null {
  const answered = decided.ACCEPTED + decided.DECLINED;
  if (answered === 0) return null;
  return Math.round((decided.ACCEPTED / answered) * 100);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export type { ResolvedPeriod };
