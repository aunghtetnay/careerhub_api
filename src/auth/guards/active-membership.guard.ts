import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MembershipService } from '../../membership/membership.service.js';
import type { AuthenticatedUser } from '../auth.types.js';

/**
 * Refuses a request when the company has no live membership.
 *
 * This is the enforcement. Hiding sidebar items is presentation and can be
 * walked around with a URL or a `curl`; a company that never paid must not
 * be able to read a candidate list by knowing the path.
 *
 * **Read from the database on every request, not from the token.** A
 * membership is activated and expired out of band by sales, and an access
 * token lives fifteen minutes — trusting a claim in it would keep a lapsed
 * company inside the product for a quarter of an hour after their access
 * ended, and would delay a new customer's access by the same amount. The
 * cost is one indexed read by primary key.
 *
 * A `PLATFORM_OPERATOR` passes regardless: they are Career Hub staff looking
 * *at* a tenant, not a tenant, and locking them out of an expired company is
 * exactly backwards — that is the account they most need to look at.
 */
@Injectable()
export class ActiveMembershipGuard implements CanActivate {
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
      select: { membershipStatus: true, membershipExpiresAt: true },
    });
    if (!company) throw new ForbiddenException('Membership required.');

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
