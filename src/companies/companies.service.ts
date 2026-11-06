import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Company, CompanyPlan, MembershipStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { UpdateCompanyDto } from './dto/update-company.dto.js';
import {
  DEFAULT_COMPANY_PAGE_SIZE,
  type QueryCompaniesDto,
} from './dto/query-companies.dto.js';
import { escapeLike } from '../common/escape-like.js';
import { PLAN_LIMITS, isUnlimited } from '../common/plan-limits.js';
import { MembershipService } from '../membership/membership.service.js';

/** `teamSize` isn't a stored column — it's the live count of that company's
 * `STAFF` users, computed on every read via a filtered Prisma `_count`
 * rather than a denormalized field nothing would keep in sync.
 *
 * `usage` is the same idea applied to the plan's two metered limits, and it
 * is returned rather than left for the client to work out: the client cannot
 * count another company's rows, and a limit the UI has to guess at is a
 * limit the UI will eventually disagree with the API about.
 *
 * `null` for an unlimited limit, so a caller can render "unlimited" instead
 * of printing a sentinel. `seats` counts `Invited` members too — an
 * unaccepted invitation still holds the seat. */
export type CompanyPage = {
  items: CompanyWithTeamSize[];
  total: number;
  page: number;
  pageSize: number;
};

export type CompanyWithTeamSize = Omit<Company, 'membershipStatus' | 'activePlan'> & {
  teamSize: number;
  /** **Derived**, not the stored column. A membership past its expiry date
   * is over whether or not anything has written that down, and this list is
   * how a platform operator scans the estate — it said `Active` for a
   * company the access guard was already refusing. */
  membershipStatus: MembershipStatus;
  /** Null unless the membership is actually live, so a lapsed plan cannot
   * render as though it were still in force. */
  activePlan: CompanyPlan | null;
  usage: {
    openJobs: { used: number; limit: number | null };
    seats: { used: number; limit: number | null };
  };
};

/** `jobs` is deliberately only the *open* ones — drafts and closed jobs are
 * free, so counting them would make the quota read wrong. */
const COMPANY_COUNTS = {
  _count: {
    select: {
      users: { where: { type: 'STAFF' as const } },
      jobs: { where: { status: 'Open' as const } },
    },
  },
} as const;

/**
 * Translates a *derived* membership status into a stored-column query.
 *
 * `ACTIVE` and `EXPIRED` are not the same question as the column of the
 * same name. A row stored `ACTIVE` whose `membershipExpiresAt` has passed
 * is expired — the guard already refuses it and the list already renders it
 * that way — so a filter has to ask the same question the badge answers.
 * `PENDING` and `NEVER_MEMBER` carry no date, so they are a plain match.
 */
function membershipWhere(status?: MembershipStatus): Prisma.CompanyWhereInput | null {
  if (!status) return null;
  const now = new Date();

  if (status === 'ACTIVE') {
    return {
      membershipStatus: 'ACTIVE',
      OR: [{ membershipExpiresAt: null }, { membershipExpiresAt: { gt: now } }],
    };
  }

  if (status === 'EXPIRED') {
    return {
      OR: [
        { membershipStatus: 'EXPIRED' },
        { membershipStatus: 'ACTIVE', membershipExpiresAt: { lte: now } },
      ],
    };
  }

  return { membershipStatus: status };
}

@Injectable()
export class CompaniesService {
  constructor(private readonly prisma: PrismaService) {}

  /** `PLATFORM_OPERATOR`-only (enforced by the controller) — Platform Admin's
   * own companies list, not scoped to any one tenant. */
  async list(query: QueryCompaniesDto = {}): Promise<CompanyPage> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_COMPANY_PAGE_SIZE;
    const q = query.q?.trim();
    // Every filter ANDed together, and all of them in SQL rather than over
    // the page: filtering after `take` would page the unfiltered set and
    // report a total that counts companies the operator cannot see.
    // Composed as an `AND` list rather than one spread object: both the
    // search and an `EXPIRED` membership filter are `OR` clauses, and
    // spreading them into the same object would silently drop the first.
    const clauses: Prisma.CompanyWhereInput[] = [];
    // Escaped for the same reason the job board's search is: a `%` typed
    // into a search box should match a percent sign, not everything.
    if (q) {
      clauses.push({
        OR: [
          { companyName: { contains: escapeLike(q), mode: 'insensitive' } },
          { careersSlug: { contains: escapeLike(q), mode: 'insensitive' } },
        ],
      });
    }
    if (query.status) clauses.push({ status: query.status });
    if (query.plan) clauses.push({ plan: query.plan });
    const membership = membershipWhere(query.membershipStatus);
    if (membership) clauses.push(membership);

    const where: Prisma.CompanyWhereInput = clauses.length ? { AND: clauses } : {};

    const [total, companies] = await this.prisma.$transaction([
      this.prisma.company.count({ where }),
      this.prisma.company.findMany({
        where,
        // Newest first: a platform operator opens this list to deal with
        // whoever just signed up, not with the oldest tenant.
        orderBy: { createdAt: 'desc' },
        include: COMPANY_COUNTS,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: await Promise.all(companies.map((company) => this.withUsage(company))),
      total,
      page,
      pageSize,
    };
  }

  async findOne(user: AuthenticatedUser, id: string): Promise<CompanyWithTeamSize> {
    this.assertCanView(user, id);
    const company = await this.prisma.company.findUnique({
      where: { id },
      include: COMPANY_COUNTS,
    });
    if (!company) throw new NotFoundException('Company not found.');
    return this.withUsage(company);
  }

  /**
   * Two entirely different actors call this through the same route: a
   * `STAFF` `ADMIN` editing their own company's public profile
   * (`CompanyProfileForm`), and a `PLATFORM_OPERATOR` flipping `status`
   * (`CompanyDetailPage`'s suspend/activate action). `@RequireStaffRole`
   * can't express "admin-only, but let platform operators through too" —
   * it always requires `staffRole` to be set, which a `PLATFORM_OPERATOR`
   * token never has — so the split is enforced here instead.
   */
  async update(user: AuthenticatedUser, id: string, dto: UpdateCompanyDto): Promise<CompanyWithTeamSize> {
    const existing = await this.prisma.company.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Company not found.');

    if (user.type === 'STAFF') {
      if (user.companyId !== id) {
        throw new ForbiddenException("Can't edit another company's profile.");
      }
      if (user.staffRole !== 'ADMIN') {
        throw new ForbiddenException('Only an admin can edit the company profile.');
      }
      if (dto.status !== undefined || dto.plan !== undefined) {
        throw new ForbiddenException('Only a platform operator can change plan or status.');
      }
    }

    if (dto.careersSlug !== undefined && dto.careersSlug !== existing.careersSlug) {
      const slugTaken = await this.prisma.company.findUnique({
        where: { careersSlug: dto.careersSlug },
      });
      if (slugTaken) throw new ConflictException('That careers URL is already taken.');
    }

    const company = await this.prisma.company.update({
      where: { id },
      data: dto,
      include: COMPANY_COUNTS,
    });
    return this.withUsage(company);
  }

  private assertCanView(user: AuthenticatedUser, id: string): void {
    if (user.type === 'STAFF' && user.companyId !== id) {
      throw new ForbiddenException("Can't view another company's profile.");
    }
  }

  private async withUsage(
    company: Company & { _count: { users: number; jobs: number } },
  ): Promise<CompanyWithTeamSize> {
    const { _count, ...rest } = company;
    const limits = PLAN_LIMITS[company.plan];
    // A second query only because the seat count differs from `teamSize`:
    // that one is every STAFF row, this one excludes `Deactivated`.
    const seatsUsed = await this.prisma.user.count({
      where: { companyId: company.id, type: 'STAFF', status: { in: ['Active', 'Invited'] } },
    });

    // One definition of "is this membership live", shared with the guard
    // and with `/membership`. Computing it here too is what stops this
    // list disagreeing with the thing that actually grants access.
    const membershipStatus = MembershipService.effectiveStatus(company);

    return {
      ...rest,
      membershipStatus,
      activePlan: membershipStatus === 'ACTIVE' ? company.activePlan : null,
      teamSize: _count.users,
      usage: {
        openJobs: {
          used: _count.jobs,
          limit: isUnlimited(limits.openJobs) ? null : limits.openJobs,
        },
        seats: { used: seatsUsed, limit: isUnlimited(limits.seats) ? null : limits.seats },
      },
    };
  }
}
