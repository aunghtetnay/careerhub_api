import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MembershipService } from '../../membership/membership.service.js';
import type { AuthenticatedUser } from '../auth.types.js';

/**
 * The one gate every employer request passes. It answers both of the
 * questions that decide whether a company may use the product at all:
 *
 * 1. **Is the company still allowed on the platform?** `CompanyStatus`.
 *    Decided by a platform operator.
 * 2. **Has it paid?** `MembershipStatus`. Decided by sales, offline.
 *
 * Suspension was the gap. `CompanyStatus` has existed since the first
 * migration and was checked in exactly two places, both of them about the
 * public job board — so suspending a company hid its jobs from the world
 * and left its own team with the entire workspace: every module in the
 * sidebar, every candidate, every CV. The platform screen said their team
 * was "locked out until reactivated", and that was simply not true.
 *
 * This is the enforcement. Hiding sidebar items is presentation and can be
 * walked around with a URL or a `curl`; a suspended company must not be
 * able to read a candidate list by knowing the path.
 *
 * **Read from the database on every request, not from the token.** Both
 * states change out of band — a suspension is an operator clicking a
 * button, a membership is activated and expired by sales — and an access
 * token lives fifteen minutes. Trusting a claim in it would leave a
 * suspended company inside the product for a quarter of an hour after the
 * decision, which is exactly the window that matters. The cost is one
 * indexed read by primary key.
 *
 * A `PLATFORM_OPERATOR` passes regardless: they are Career Hub staff
 * looking *at* a tenant, not a tenant, and locking them out of a suspended
 * or expired company is exactly backwards — that is the account they most
 * need to look at.
 */
@Injectable()
export class CompanyAccessGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;

    // No session is not this guard's decision — `JwtAuthGuard` runs first
    // and has already refused. Reaching here without one means the route is
    // misconfigured, and failing closed is the safe reading.
    if (!user) throw new ForbiddenException('Membership required.');
    if (user.type === 'PLATFORM_OPERATOR') return true;
    if (!user.companyId) throw new ForbiddenException('Membership required.');

    const company = await this.prisma.company.findUnique({
      where: { id: user.companyId },
      select: { status: true, membershipStatus: true, membershipExpiresAt: true },
    });
    if (!company) throw new ForbiddenException('Membership required.');

    // Checked before the membership: a suspended company that also has a
    // live subscription must be told it is suspended, not invited to renew
    // something that is not the problem.
    if (company.status === 'Suspended') {
      throw new ForbiddenException({
        message:
          'This company has been suspended. Contact Career Hub support to have it reinstated.',
        code: 'COMPANY_SUSPENDED',
      });
    }

    if (!MembershipService.hasPlatformAccess(company)) {
      // The status is in the message on purpose: the client uses it to send
      // someone to the right screen — a renewal reads differently from a
      // first-time pitch — and a bare 403 would make every case look the
      // same to a user who has in fact already paid and lapsed.
      throw new ForbiddenException({
        message: 'An active membership is required to use this feature.',
        membershipStatus: MembershipService.effectiveStatus(company),
        code: 'MEMBERSHIP_REQUIRED',
      });
    }

    return true;
  }
}
