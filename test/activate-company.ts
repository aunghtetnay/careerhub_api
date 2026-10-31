import { INestApplication } from '@nestjs/common';
import type { CompanyPlan } from '@prisma/client';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Turns a freshly self-registered company into a fully-enabled tenant:
 * approved, on an unlimited plan, with a live membership.
 *
 * Two gates make this necessary. Registration leaves a company `Pending`,
 * and a pending company cannot publish a job or appear on the public board.
 * And `CompanyPlan` now meters open jobs and team seats, so the default
 * Starter plan (3 of each) trips any spec that posts a fourth job or invites
 * a fourth member. And registration leaves `membershipStatus` at
 * `NEVER_MEMBER`, which `ActiveMembershipGuard` refuses outright.
 *
 * Most specs register an employer purely as scaffolding — they are testing
 * jobs, candidates, applications or the team roster, not billing or
 * approval. Doing this through the API would mean every one of them logging
 * in a platform operator, which is noise, and would leave both gates tested
 * incidentally in a dozen places instead of properly in one each
 * (`company-approval.e2e-spec`, `plan-limits.e2e-spec` and
 * `membership.e2e-spec`).
 *
 * Pass `plan` when the plan is the point.
 */
export async function activateCompany(
  app: INestApplication<App>,
  companyId: string,
  options: { plan?: CompanyPlan } = {},
): Promise<void> {
  await app.get(PrismaService).company.update({
    where: { id: companyId },
    data: {
      status: 'Active',
      plan: options.plan ?? 'Enterprise',
      membershipStatus: 'ACTIVE',
      activePlan: options.plan ?? 'Enterprise',
      membershipActivatedAt: new Date(),
    },
  });
}

/**
 * A live membership *without* touching `CompanyStatus`.
 *
 * The two gates are independent — platform approval and a paid
 * subscription — and `company-approval.e2e-spec` needs a company that is
 * `Pending` approval yet able to reach the endpoints whose approval rule it
 * is testing. Calling `activateCompany` there would approve away the very
 * thing under test.
 */
export async function grantMembership(
  app: INestApplication<App>,
  companyId: string,
): Promise<void> {
  await app.get(PrismaService).company.update({
    where: { id: companyId },
    data: {
      membershipStatus: 'ACTIVE',
      activePlan: 'Enterprise',
      plan: 'Enterprise',
      membershipActivatedAt: new Date(),
    },
  });
}
