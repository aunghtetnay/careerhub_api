import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { CreateJobDto } from './dto/create-job.dto.js';
import type { QueryJobsDto } from './dto/query-jobs.dto.js';
import type { PostedWithin, QueryPublicJobsDto } from './dto/query-public-jobs.dto.js';
import { publicJobSelect, toPublicJob, type PublicJob } from './public-job.js';
import type { UpdateJobDto } from './dto/update-job.dto.js';
import type { JobQuestionDto } from './dto/job-question.dto.js';
import { PLAN_LIMITS, isUnlimited } from '../common/plan-limits.js';
import { escapeLike } from '../common/escape-like.js';

export type { PublicJob } from './public-job.js';

export type PublicJobPage = { items: PublicJob[]; total: number; page: number; pageSize: number };

export type PublicJobFacets = {
  total: number;
  companyCount: number;
  companyNames: string[];
  categories: { value: string; count: number }[];
  locations: { value: string; count: number }[];
};

const DEFAULT_PAGE_SIZE = 10;

/**
 * What the public site is allowed to see: an open job *at an approved
 * company*. The company clause is the new half — before it, a company could
 * self-register and have its jobs on the public board seconds later, with
 * `CompanyStatus` recorded but never once checked anywhere in this app.
 *
 * Applied in one place so the list, the detail page and the facet counts
 * can never disagree about what is public. A suspended company's jobs
 * disappear from all three at once, which is the point of suspending it.
 */
function publiclyVisible(): Prisma.JobWhereInput {
  return {
    status: 'Open',
    archivedAt: null,
    company: { status: 'Active' },
    // A job past its closing date stops being public without anyone having
    // to act on it. Done as a filter rather than a scheduled job that flips
    // `status`: a cron can fail, run late, or be forgotten in a new
    // environment, and a listing that quietly keeps showing expired roles is
    // exactly the failure candidates notice. The stored status stays `Open`
    // so the recruiter still sees it on their own board and can decide what
    // to do with it.
    OR: [{ closingDate: null }, { closingDate: { gte: new Date() } }],
  };
}

/** Every staff-side read and write returns the job with its screening
 * questions in display order, so the edit form can prefill from one call. */
const withQuestions = {
  questions: { orderBy: { order: 'asc' } },
} as const satisfies Prisma.JobInclude;

export type JobWithQuestions = Prisma.JobGetPayload<{ include: typeof withQuestions }>;

const POSTED_WITHIN_DAYS: Record<PostedWithin, number> = { '1d': 1, '7d': 7, '30d': 30 };

@Injectable()
export class JobsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Archived jobs are excluded unless asked for — `?archived=true` is the
   * archive view, not a filter on top of the normal one. */
  async list(user: AuthenticatedUser, query: QueryJobsDto): Promise<JobWithQuestions[]> {
    const companyId = this.resolveCompanyId(user, query.companyId);
    return this.prisma.job.findMany({
      where: {
        companyId,
        ...(query.status ? { status: query.status } : {}),
        archivedAt: query.archived ? { not: null } : null,
      },
      orderBy: { postedAt: 'desc' },
      include: withQuestions,
    });
  }

  /**
   * Soft delete. A hard delete would take the job's applicants, interviews,
   * offers and hires with it — the hiring record of everyone who ever
   * applied — so there is no hard delete to offer.
   *
   * Archiving also closes the job. Leaving an archived job `Open` would mean
   * a row that reads as open everywhere it is still counted, including
   * against the plan's open-job quota.
   */
  async archive(user: AuthenticatedUser, id: string): Promise<JobWithQuestions> {
    const job = await this.findOne(user, id);
    if (job.archivedAt) throw new BadRequestException('This job is already archived.');
    return this.prisma.job.update({
      where: { id: job.id },
      data: { archivedAt: new Date(), status: 'Closed' },
      include: withQuestions,
    });
  }

  /** Restores to `Closed`, never straight back to `Open`: republishing is a
   * decision, and it has to go through the plan-limit check like any other. */
  async restore(user: AuthenticatedUser, id: string): Promise<JobWithQuestions> {
    const job = await this.findOne(user, id);
    if (!job.archivedAt) throw new BadRequestException('This job is not archived.');
    return this.prisma.job.update({
      where: { id: job.id },
      data: { archivedAt: null },
      include: withQuestions,
    });
  }

  /**
   * No-auth, cross-company — the public `/jobs` board. Only `Open` postings,
   * filtered and paginated **in the database**, not in the browser, so the
   * payload stays one page long however many jobs exist. Every filter here
   * is an index-friendly equality/range except `q`/`location`, which are
   * `ILIKE` substring scans; worth a trigram index once the table is large.
   */
  async listPublic(query: QueryPublicJobsDto): Promise<PublicJobPage> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const where = this.publicWhere(query);

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.job.count({ where }),
      this.prisma.job.findMany({
        where,
        select: publicJobSelect,
        orderBy: [{ postedAt: query.sort === 'oldest' ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { items: rows.map(toPublicJob), total, page, pageSize };
  }

  /** Filter options and headline numbers for the public site — every value
   * derived from what is actually posted (there is no fixed taxonomy), and
   * counted over all open jobs, not the current filtered page. */
  async publicFacets(): Promise<PublicJobFacets> {
    const open = publiclyVisible();
    const [total, byDepartment, byLocation, companies] = await Promise.all([
      this.prisma.job.count({ where: open }),
      this.prisma.job.groupBy({ by: ['department'], where: open, _count: { _all: true } }),
      this.prisma.job.groupBy({ by: ['location'], where: open, _count: { _all: true } }),
      this.prisma.company.findMany({
        where: { jobs: { some: open } },
        select: { companyName: true },
        orderBy: { companyName: 'asc' },
      }),
    ]);

    const toFacet = (value: string, count: number) => ({ value, count });
    return {
      total,
      companyCount: companies.length,
      companyNames: companies.map((company) => company.companyName),
      categories: byDepartment
        .map((row) => toFacet(row.department, row._count._all))
        .sort((a, b) => a.value.localeCompare(b.value)),
      locations: byLocation
        .map((row) => toFacet(row.location, row._count._all))
        .sort((a, b) => a.value.localeCompare(b.value)),
    };
  }

  /** One open job for `/jobs/:jobId` — a draft or closed posting is a 404
   * here, same as one that doesn't exist. */
  async findPublic(id: string): Promise<PublicJob> {
    const job = await this.prisma.job.findFirst({
      where: { id, ...publiclyVisible() },
      select: publicJobSelect,
    });
    if (!job) throw new NotFoundException('Job not found.');
    return toPublicJob(job);
  }

  private publicWhere(query: QueryPublicJobsDto): Prisma.JobWhereInput {
    const and: Prisma.JobWhereInput[] = [publiclyVisible()];
    const q = query.q?.trim();
    if (q) {
      // Escaped, not sanitised — the user's `%` should match a literal
      // percent sign, not every job on the board.
      const term = escapeLike(q);
      and.push({
        OR: [
          { title: { contains: term, mode: 'insensitive' } },
          { department: { contains: term, mode: 'insensitive' } },
          { company: { companyName: { contains: term, mode: 'insensitive' } } },
        ],
      });
    }
    const location = query.location?.trim();
    if (location) {
      and.push({
        OR: [
          { location: { contains: escapeLike(location), mode: 'insensitive' } },
          ...(location.toLowerCase() === 'remote' ? [{ workMode: 'REMOTE' as const }] : []),
        ],
      });
    }
    if (query.categories?.length) and.push({ department: { in: query.categories } });
    if (query.types?.length) and.push({ employmentType: { in: query.types } });
    if (query.modes?.length) and.push({ workMode: { in: query.modes } });
    if (query.postedWithin) {
      const days = POSTED_WITHIN_DAYS[query.postedWithin];
      and.push({ postedAt: { gte: new Date(Date.now() - days * 86_400_000) } });
    }
    return { AND: and };
  }

  async findOne(
    user: AuthenticatedUser,
    id: string,
    companyIdParam?: string,
  ): Promise<JobWithQuestions> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    const job = await this.prisma.job.findFirst({ where: { id, companyId }, include: withQuestions });
    if (!job) throw new NotFoundException('Job not found.');
    return job;
  }

  /** A range must not be inverted. Either bound may stand alone — "from
   * 2,000,000" and "up to 5,000,000" are both real postings — so this only
   * fires when both are given. */
  /**
   * Publishing is the line, not using the product. A pending company can
   * write its profile, invite its team and draft jobs — it just cannot put
   * anything in front of candidates until a platform operator approves it.
   * The message says which case it is, because "pending review" and
   * "suspended" call for completely different actions from the reader.
   */
  private async assertCanPublish(companyId: string): Promise<void> {
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { status: true, plan: true },
    });
    if (company.status === 'Pending') {
      throw new ForbiddenException(
        'Your company is awaiting approval. You can keep jobs as drafts until then.',
      );
    }
    if (company.status === 'Suspended') {
      throw new ForbiddenException('This company is suspended and cannot publish jobs.');
    }

    const limit = PLAN_LIMITS[company.plan].openJobs;
    if (isUnlimited(limit)) return;

    // Counted at the moment of publishing rather than tracked as a running
    // total: a stored counter drifts the first time a job is closed by some
    // path that forgets to decrement it, and this is not a hot path.
    const open = await this.prisma.job.count({ where: { companyId, status: 'Open' } });
    if (open >= limit) {
      throw new ForbiddenException(
        `The ${company.plan} plan allows ${limit} open ${limit === 1 ? 'job' : 'jobs'} at a time. Close or pause one, or upgrade.`,
      );
    }
  }

  /**
   * A closing date in 2020 used to be accepted. Rejected at the point of
   * *setting* it rather than by a validator on the field, so that editing a
   * job whose date has since passed stays possible.
   */
  private assertClosingDateAhead(closingDate?: string): void {
    if (!closingDate) return;
    // End of the given day, matching what the field means to a user: a job
    // closing "today" is still open today.
    const closes = new Date(closingDate);
    closes.setHours(23, 59, 59, 999);
    if (closes.getTime() < Date.now()) {
      throw new BadRequestException('The closing date must be today or later.');
    }
  }

  private assertSalaryRange(min?: number | null, max?: number | null): void {
    if (min != null && max != null && min > max) {
      throw new BadRequestException('salaryMin cannot be greater than salaryMax.');
    }
  }

  /**
   * Trims, drops blank options, and turns each question into the nested
   * `create` row with its position as `order`. Options only survive on a
   * `CHOICE` question, which must end up with at least two distinct ones —
   * a single-option "choice" can't be answered any way but one.
   */
  private normalizeQuestions(questions: JobQuestionDto[]): Prisma.JobQuestionCreateWithoutJobInput[] {
    return questions.map((question, index) => {
      const options =
        question.type === 'CHOICE'
          ? Array.from(new Set(question.options.map((option) => option.trim()).filter(Boolean)))
          : [];
      if (question.type === 'CHOICE' && options.length < 2) {
        throw new BadRequestException(
          `Question ${index + 1}: a multiple-choice question needs at least two options.`,
        );
      }
      return {
        prompt: question.prompt.trim(),
        type: question.type,
        options,
        required: question.required,
        order: index,
      };
    });
  }

  async create(user: AuthenticatedUser, dto: CreateJobDto): Promise<JobWithQuestions> {
    // `@RequireType('STAFF')` on the controller guarantees `companyId` is set
    // — never a body field, same rule the FE's own `addJob(input, companyId)`
    // already followed (companyId is a second, session-derived parameter).
    this.assertSalaryRange(dto.salaryMin, dto.salaryMax);
    this.assertClosingDateAhead(dto.closingDate);
    if (dto.status === 'Open') await this.assertCanPublish(user.companyId!);

    return this.prisma.job.create({
      data: {
        companyId: user.companyId!,
        title: dto.title,
        department: dto.department,
        location: dto.location,
        workMode: dto.workMode,
        employmentType: dto.employmentType,
        status: dto.status,
        openings: dto.openings,
        salaryMin: dto.salaryMin,
        salaryMax: dto.salaryMax,
        salaryCurrency: dto.salaryCurrency,
        closingDate: dto.closingDate ? new Date(dto.closingDate) : undefined,
        postedById: user.sub,
        tags: dto.tags,
        requirements: dto.requirements,
        questions: dto.questions?.length
          ? { create: this.normalizeQuestions(dto.questions) }
          : undefined,
      },
      include: withQuestions,
    });
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateJobDto): Promise<JobWithQuestions> {
    const job = await this.findOne(user, id);
    // Against the values that will be in force after the patch, not just the
    // ones this request carries — raising only the minimum must still be
    // checked against the maximum already stored.
    this.assertSalaryRange(
      dto.salaryMin ?? job.salaryMin,
      dto.salaryMax ?? job.salaryMax,
    );
    // Compared against what is stored: re-sending the date a job already
    // has must keep working, or an expired job could never be edited at all
    // — the FE posts the whole form back, including the old date.
    if (dto.closingDate !== undefined) {
      const changed = job.closingDate?.toISOString() !== new Date(dto.closingDate).toISOString();
      if (changed) this.assertClosingDateAhead(dto.closingDate);
    }

    if (job.archivedAt && dto.status === 'Open') {
      throw new BadRequestException('Restore this job from the archive before publishing it.');
    }

    // Only on the transition *into* Open. A pending company must still be
    // able to edit, close and reopen-as-draft its own drafts — the gate is on
    // publishing to the public board, not on using the product.
    if (dto.status === 'Open' && job.status !== 'Open') {
      await this.assertCanPublish(job.companyId);
    }

    // Listed field by field rather than spread: `dto` is a class instance,
    // and spreading one drops its prototype (oxlint's `no-misused-spread`).
    return this.prisma.job.update({
      where: { id: job.id },
      data: {
        title: dto.title,
        department: dto.department,
        location: dto.location,
        workMode: dto.workMode,
        employmentType: dto.employmentType,
        status: dto.status,
        openings: dto.openings,
        salaryMin: dto.salaryMin,
        salaryMax: dto.salaryMax,
        salaryCurrency: dto.salaryCurrency,
        closingDate: dto.closingDate ? new Date(dto.closingDate) : undefined,
        tags: dto.tags,
        requirements: dto.requirements,
        // Replace-the-set in the same write: delete then recreate, so the
        // job is never seen with half its questions.
        questions: dto.questions
          ? { deleteMany: {}, create: this.normalizeQuestions(dto.questions) }
          : undefined,
      },
      include: withQuestions,
    });
  }

  /** Server-side clone — new id, reset to `Draft` with no applicants of its
   * own yet, same rule the FE's own `duplicateJob` already encoded. */
  async duplicate(user: AuthenticatedUser, id: string): Promise<JobWithQuestions> {
    const source = await this.findOne(user, id);
    return this.prisma.job.create({
      data: {
        companyId: source.companyId,
        title: `${source.title} (Copy)`,
        department: source.department,
        location: source.location,
        workMode: source.workMode,
        employmentType: source.employmentType,
        status: 'Draft',
        openings: source.openings,
        salaryMin: source.salaryMin,
        salaryMax: source.salaryMax,
        salaryCurrency: source.salaryCurrency,
        closingDate: source.closingDate,
        candidates: 0,
        candidateNames: [],
        postedById: user.sub,
        tags: source.tags,
        requirements: source.requirements,
        questions: {
          create: source.questions.map(({ prompt, type, options, required, order }) => ({
            prompt,
            type,
            options,
            required,
            order,
          })),
        },
      },
      include: withQuestions,
    });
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
