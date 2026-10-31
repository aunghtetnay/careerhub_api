import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Company, CompanyPlan, MembershipStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PLAN_CATALOGUE, findPlan } from '../common/plan-limits.js';
import type { MembershipView } from './membership.types.js';
import type { RequestMembershipDto } from './dto/request-membership.dto.js';
import type { ActivateMembershipDto } from './dto/activate-membership.dto.js';

/** Where a new membership request is sent for offline processing. Overridable
 * so a staging deployment does not mail the real sales inbox. */
const DEFAULT_SALES_EMAIL = 'sales.careerhub@gmail.com';

@Injectable()
export class MembershipService {
  private readonly logger = new Logger(MembershipService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /** The plans on sale. Static today; an endpoint rather than a constant in
   * the client so prices can change without shipping a frontend. */
  listPlans() {
    return PLAN_CATALOGUE;
  }

  /**
   * The stored `membershipStatus` is a cache, not the fact. A membership
   * whose `membershipExpiresAt` has passed is over whether or not anything
   * has run to write that down — the same reasoning the job board applies to
   * closing dates, and for the same reason: a scheduled task that fails, runs
   * late, or is missing in a new environment would silently keep granting
   * access that has been paid for and lapsed.
   *
   * Computed on read so there is exactly one definition of "is this
   * membership live", used by the guard and by every screen.
   */
  static effectiveStatus(company: {
    membershipStatus: MembershipStatus;
    membershipExpiresAt: Date | null;
  }): MembershipStatus {
    if (
      company.membershipStatus === 'ACTIVE' &&
      company.membershipExpiresAt !== null &&
      company.membershipExpiresAt.getTime() <= Date.now()
    ) {
      return 'EXPIRED';
    }
    return company.membershipStatus;
  }

  /** The one question the access guard asks. */
  static hasPlatformAccess(company: {
    membershipStatus: MembershipStatus;
    membershipExpiresAt: Date | null;
  }): boolean {
    return MembershipService.effectiveStatus(company) === 'ACTIVE';
  }

  async view(user: AuthenticatedUser, companyIdParam?: string): Promise<MembershipView> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found.');
    return this.toView(company);
  }

  /**
   * A company asks for a plan. Deliberately does **not** activate anything:
   * money changes hands offline, and a screen that said "active" before that
   * happened would be a lie the product could not back up.
   *
   * Idempotent under the ways a duplicate actually happens — a double-click,
   * a refresh that replays the POST, two tabs. The compare-and-set below is
   * a single atomic statement, so two simultaneous requests cannot both win.
   */
  async request(user: AuthenticatedUser, dto: RequestMembershipDto): Promise<MembershipView> {
    if (user.type !== 'STAFF') {
      throw new ForbiddenException('Only a company account can request a membership.');
    }
    const companyId = user.companyId!;

    // Checked against the catalogue, not just the enum: a plan can be pulled
    // from sale between the page loading and the user confirming.
    if (!findPlan(dto.plan)) {
      throw new BadRequestException('That plan is no longer available.');
    }

    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    const status = MembershipService.effectiveStatus(company);

    if (status === 'PENDING') {
      throw new ConflictException('A membership request is already being reviewed.');
    }
    if (status === 'ACTIVE') {
      throw new ConflictException('This company already has an active membership.');
    }

    const requester = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.sub },
      select: { name: true, email: true },
    });

    const requestedAt = new Date();

    // Compare-and-set: the `membershipStatus` in the `where` is what makes
    // this safe. A second request arriving at the same moment matches zero
    // rows and is rejected below, so no company can end up with two PENDING
    // requests or two emails to sales.
    const { created } = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.company.updateMany({
        where: {
          id: companyId,
          // The same "the stored status is a cache" rule the read path
          // applies, expressed as a filter. Without the second branch a
          // membership that lapsed by its own expiry date — rather than by
          // someone calling `expire` — could never be renewed: it reads as
          // EXPIRED everywhere and stores ACTIVE, so this claim matched
          // nothing and the company was told a request was already open.
          OR: [
            { membershipStatus: { in: ['NEVER_MEMBER', 'EXPIRED'] } },
            { membershipStatus: 'ACTIVE', membershipExpiresAt: { lte: requestedAt } },
          ],
        },
        data: {
          membershipStatus: 'PENDING',
          requestedPlan: dto.plan,
          membershipRequestedAt: requestedAt,
        },
      });
      if (claimed.count === 0) return { created: null };

      const request = await tx.membershipRequest.create({
        data: {
          companyId,
          plan: dto.plan,
          requestedById: user.sub,
          requestedByName: requester.name,
          requestedByEmail: requester.email,
        },
      });
      return { created: request };
    });

    if (!created) {
      throw new ConflictException('A membership request is already being reviewed.');
    }

    // After the transaction, and never inside it: the request is recorded
    // whether or not the mail goes out. A membership request that vanished
    // because an email provider was down would be the worst possible
    // failure here — the company would be told nothing happened while sales
    // has no idea they asked.
    await this.notifySales(company, dto.plan, requester, requestedAt);

    return this.view(user);
  }

  /**
   * Offline activation. `PLATFORM_OPERATOR` only, enforced at the controller
   * — this is the write that grants access to the paid product.
   *
   * Works from any non-active state, including straight from `NEVER_MEMBER`
   * for a company sales onboarded without them clicking anything.
   */
  async activate(
    companyId: string,
    dto: ActivateMembershipDto,
  ): Promise<MembershipView> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found.');

    // Falls back to what they asked for, then to the plan on the company
    // record. Refusing rather than guessing when there is nothing to fall
    // back to: activating a membership onto an unknown plan would leave the
    // quota limits reading from a plan nobody chose.
    const plan = dto.plan ?? company.requestedPlan ?? company.plan;
    if (!findPlan(plan)) {
      throw new BadRequestException('That plan is not on sale — name one explicitly.');
    }

    const now = new Date();
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException('The expiry date must be in the future.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // Closes the open request, if there is one. There may not be —
      // activation does not require that the company asked first.
      await tx.membershipRequest.updateMany({
        where: { companyId, status: 'PENDING' },
        data: { status: 'APPROVED', decidedAt: now, decisionNote: dto.note },
      });

      return tx.company.update({
        where: { id: companyId },
        data: {
          membershipStatus: 'ACTIVE',
          activePlan: plan,
          // Kept in step so the enforced quotas follow the plan that was
          // actually sold, not the one ticked at signup.
          plan,
          membershipActivatedAt: now,
          membershipExpiresAt: expiresAt,
          // Re-arms the "ending soon" notice for the new term. Without
          // this, a company that renewed would never be warned again.
          membershipExpiryNoticeAt: null,
        },
      });
    });

    return this.toView(updated);
  }

  /**
   * Ends a membership now. Separate from letting `membershipExpiresAt` lapse,
   * for the case where sales needs it gone today.
   *
   * `activePlan` is cleared but `plan` is not: the quota limits still have to
   * resolve to something, and the history of what they were on is worth more
   * than a null.
   */
  async expire(companyId: string): Promise<MembershipView> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found.');
    if (company.membershipStatus !== 'ACTIVE') {
      throw new BadRequestException('Only an active membership can be expired.');
    }

    const updated = await this.prisma.company.update({
      where: { id: companyId },
      data: {
        membershipStatus: 'EXPIRED',
        activePlan: null,
        membershipExpiresAt: new Date(),
      },
    });
    return this.toView(updated);
  }

  /** The audit trail, newest first. Platform-operator view. */
  listRequests(companyId: string) {
    return this.prisma.membershipRequest.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private toView(company: Company): MembershipView {
    const status = MembershipService.effectiveStatus(company);
    return {
      status,
      // A company that has been activated at least once has a timestamp for
      // it, and that timestamp is never cleared. This is what separates a
      // renewal from a first sale.
      hasBeenMember: company.membershipActivatedAt !== null,
      // Null while not live, so a lapsed membership cannot render as though
      // the old plan were still in force.
      activePlan: status === 'ACTIVE' ? company.activePlan : null,
      requestedPlan: company.requestedPlan,
      requestedAt: company.membershipRequestedAt?.toISOString() ?? null,
      activatedAt: company.membershipActivatedAt?.toISOString() ?? null,
      expiresAt: company.membershipExpiresAt?.toISOString() ?? null,
      canAccessPlatform: status === 'ACTIVE',
    };
  }

  /**
   * Never throws. `MailService.send` already swallows its own delivery
   * errors; this adds a log line naming the company, so a request that sales
   * never saw can be traced without digging through the provider's dashboard.
   */
  private async notifySales(
    company: Company,
    plan: CompanyPlan,
    requester: { name: string; email: string },
    requestedAt: Date,
  ): Promise<void> {
    const to = this.config.get<string>('SALES_EMAIL') ?? DEFAULT_SALES_EMAIL;
    const planName = findPlan(plan)?.name ?? plan;
    const when = requestedAt.toISOString();

    const lines = [
      'A new Career Hub membership request has been submitted.',
      '',
      `Company: ${company.companyName}`,
      `Company ID: ${company.id}`,
      `Requested by: ${requester.name}`,
      `Email: ${requester.email}`,
      `Selected plan: ${planName}`,
      'Status: PENDING',
      `Requested at: ${when}`,
      '',
      'Please process this request offline.',
    ];

    try {
      await this.mail.send({
        to,
        subject: `New Membership Request - ${company.companyName}`,
        text: lines.join('\n'),
        html: lines
          .map((line) => (line === '' ? '<p></p>' : `<p>${escapeHtml(line)}</p>`))
          .join(''),
      });
    } catch (error) {
      this.logger.error(
        `Membership request for ${company.companyName} (${company.id}) was recorded, but the sales email failed: ${String(error)}`,
      );
    }
  }

  private resolveCompanyId(user: AuthenticatedUser, queryCompanyId?: string): string {
    if (user.type === 'STAFF') return user.companyId!;
    if (!queryCompanyId) {
      throw new BadRequestException('companyId query parameter is required.');
    }
    return queryCompanyId;
  }
}

/** The company name and the requester's are user-controlled and go into an
 * HTML email. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
