import { BadRequestException, Injectable } from '@nestjs/common';
import type { PipelineStage, RejectionReason } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { QueryPipelineReportDto } from './dto/query-pipeline-report.dto.js';
import { resolvePeriod } from './dto/period.dto.js';

/**
 * The happy-path progression. `Rejected` is a branch off it, not a step in
 * it, so it is never a funnel stage — it is reported separately, by reason.
 *
 * Pinned to this canonical order deliberately: a company can rename and
 * reorder its stages for *display* (Settings → Pipeline stages), and letting
 * that reorder the funnel would silently corrupt every conversion number.
 */
const FUNNEL_STAGES: PipelineStage[] = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'];

const DAY_MS = 24 * 60 * 60 * 1000;
/** A candidate sitting this long in one non-terminal stage is usually being
 * forgotten rather than considered. Same threshold the board colours at. */
const STALLED_DAYS = 14;

export type FunnelStep = {
  stage: PipelineStage;
  /** How many of the cohort ever reached this stage — from history, not from
   * where they happen to be now. */
  reached: number;
  /** Percent of the previous step that got this far. 100 for the first. */
  conversionPct: number;
};

export type StageDuration = {
  stage: PipelineStage;
  /** Mean days for *completed* spells only — a candidate still sitting in
   * the stage has not finished it, and counting them would drag every
   * average toward "however long the newest applicant has been waiting". */
  avgDays: number;
  medianDays: number;
  /** How many completed spells the two numbers above are based on. Shown so
   * a mean over three candidates is not read as a trend. */
  samples: number;
};

export type PipelineReport = {
  /** Cohort definition, stated in the response so a reader never has to
   * guess what the numbers cover. `windowDays` is kept alongside the two
   * instants because a caller still has to render "the last 90 days"
   * somewhere, and recomputing it from the dates in every client is how
   * two clients end up disagreeing by one. */
  windowDays: number;
  from: string;
  to: string;
  cohortSize: number;
  funnel: FunnelStep[];
  timeInStage: StageDuration[];
  timeToHire: { medianDays: number; avgDays: number; hires: number } | null;
  /** Rejections that *happened* in the window, whenever the candidate
   * entered — a different question from the cohort funnel above, and the one
   * a hiring lead actually asks about a quarter. */
  rejections: { reason: RejectionReason | 'Unrecorded'; count: number }[];
  /** Current state, not windowed: who is stuck right now. */
  stalled: {
    thresholdDays: number;
    byStage: { stage: PipelineStage; count: number }[];
    total: number;
  };
};

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Everything here is derived from `CandidateStageEvent`, which is why it
   * could not exist before stage history did. The old client-side Analytics
   * screen inferred a funnel from each candidate's *current* stage; that
   * cannot tell a candidate who passed through Interview and was rejected
   * from one who never got there.
   */
  async pipelineReport(
    user: AuthenticatedUser,
    query: QueryPipelineReportDto,
  ): Promise<PipelineReport> {
    const companyId = this.resolveCompanyId(user, query.companyId);
    const period = resolvePeriod(query);

    // The cohort: candidates who entered in the window. Their whole history
    // comes along, including events after the window, because "how far did
    // this intake get" is a question about the people, not the dates.
    const cohort = await this.prisma.candidate.findMany({
      where: { companyId, createdAt: { gte: period.from, lt: period.to } },
      select: {
        id: true,
        stageEvents: {
          orderBy: { createdAt: 'asc' },
          select: { toStage: true, createdAt: true },
        },
      },
    });

    return {
      windowDays: period.days,
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      cohortSize: cohort.length,
      funnel: this.funnel(cohort),
      timeInStage: this.timeInStage(cohort),
      timeToHire: this.timeToHire(cohort),
      rejections: await this.rejections(companyId, period.from, period.to),
      stalled: await this.stalled(companyId),
    };
  }

  /** "Ever reached", from the trail — not "is at or past", which is all the
   * current-stage column can support. */
  private funnel(cohort: { stageEvents: { toStage: PipelineStage }[] }[]): FunnelStep[] {
    const reached = new Map<PipelineStage, number>();
    for (const candidate of cohort) {
      const stages = new Set(candidate.stageEvents.map((event) => event.toStage));
      for (const stage of FUNNEL_STAGES) {
        if (stages.has(stage)) reached.set(stage, (reached.get(stage) ?? 0) + 1);
      }
    }

    let previous: number | null = null;
    return FUNNEL_STAGES.map((stage) => {
      const count = reached.get(stage) ?? 0;
      const conversionPct =
        previous === null ? 100 : previous === 0 ? 0 : Math.round((count / previous) * 100);
      previous = count;
      return { stage, reached: count, conversionPct };
    });
  }

  /**
   * A "spell" is one event to the next. The last event has no next one, so
   * that spell is still running and is excluded — including it would mean
   * every average drifts upward simply because time passes.
   */
  private timeInStage(
    cohort: { stageEvents: { toStage: PipelineStage; createdAt: Date }[] }[],
  ): StageDuration[] {
    const spells = new Map<PipelineStage, number[]>();
    for (const candidate of cohort) {
      const events = candidate.stageEvents;
      for (let index = 0; index < events.length - 1; index += 1) {
        const days = (events[index + 1].createdAt.getTime() - events[index].createdAt.getTime()) / DAY_MS;
        const bucket = spells.get(events[index].toStage) ?? [];
        bucket.push(days);
        spells.set(events[index].toStage, bucket);
      }
    }

    return FUNNEL_STAGES.filter((stage) => stage !== 'Hired').map((stage) => {
      const values = spells.get(stage) ?? [];
      return {
        stage,
        avgDays: round1(mean(values)),
        medianDays: round1(median(values)),
        samples: values.length,
      };
    });
  }

  /** First event to the `Hired` event. Median as well as mean, because one
   * six-month hire skews a mean over a handful of them badly. */
  private timeToHire(
    cohort: { stageEvents: { toStage: PipelineStage; createdAt: Date }[] }[],
  ): PipelineReport['timeToHire'] {
    const durations: number[] = [];
    for (const candidate of cohort) {
      const events = candidate.stageEvents;
      const hired = events.find((event) => event.toStage === 'Hired');
      if (!hired || events.length === 0) continue;
      durations.push((hired.createdAt.getTime() - events[0].createdAt.getTime()) / DAY_MS);
    }

    if (durations.length === 0) return null;
    return {
      medianDays: round1(median(durations)),
      avgDays: round1(mean(durations)),
      hires: durations.length,
    };
  }

  /**
   * Grouped in the database rather than in memory — this is the one read
   * here that is not bounded by the cohort, so it could be large.
   *
   * `Unrecorded` covers rejections made before reasons were required, and
   * the backfilled history. Naming it beats dropping those rows and
   * reporting a total that does not match the pipeline.
   */
  private async rejections(companyId: string, from: Date, to: Date) {
    const grouped = await this.prisma.candidateStageEvent.groupBy({
      by: ['reason'],
      where: {
        toStage: 'Rejected',
        createdAt: { gte: from, lt: to },
        candidate: { companyId },
      },
      _count: { _all: true },
    });

    return grouped
      .map((row) => ({
        reason: (row.reason ?? 'Unrecorded') as RejectionReason | 'Unrecorded',
        count: row._count._all,
      }))
      .sort((a, b) => b.count - a.count);
  }

  /**
   * Who is stuck right now, by stage. Deliberately not windowed: "which of
   * my candidates have gone quiet" is a question about today, and a date
   * filter would hide exactly the oldest ones it should surface.
   *
   * Applied is included — a stalled inbox is still a stalled inbox — but
   * the terminal stages are not, since nothing is waiting on them.
   */
  private async stalled(companyId: string) {
    const cutoff = new Date(Date.now() - STALLED_DAYS * DAY_MS);
    const candidates = await this.prisma.candidate.findMany({
      where: { companyId, stage: { notIn: ['Hired', 'Rejected'] } },
      select: {
        stage: true,
        stageEvents: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
    });

    const byStage = new Map<PipelineStage, number>();
    let total = 0;
    for (const candidate of candidates) {
      const since = candidate.stageEvents[0]?.createdAt;
      if (!since || since > cutoff) continue;
      byStage.set(candidate.stage, (byStage.get(candidate.stage) ?? 0) + 1);
      total += 1;
    }

    return {
      thresholdDays: STALLED_DAYS,
      byStage: FUNNEL_STAGES.filter((stage) => stage !== 'Hired').map((stage) => ({
        stage,
        count: byStage.get(stage) ?? 0,
      })),
      total,
    };
  }

  /** Same rule as every other company-scoped read in this app. */
  private resolveCompanyId(user: AuthenticatedUser, queryCompanyId?: string): string {
    if (user.type === 'STAFF') return user.companyId!;
    if (!queryCompanyId) {
      throw new BadRequestException('companyId query parameter is required.');
    }
    return queryCompanyId;
  }
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
