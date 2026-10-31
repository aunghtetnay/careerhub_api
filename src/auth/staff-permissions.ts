import type { StaffRole } from '@prisma/client';

/**
 * Who may *change* hiring data — jobs, candidates, interviews, offers, and
 * hires. Every other staff role (today just `INTERVIEWER`) is read-only on
 * all of it: they can see everything their company has, but not edit it.
 *
 * Settings-level writes are narrower still and stay `ADMIN`-only where they
 * already were: Team (`UsersController`), Pipeline stages
 * (`PipelineStagesController`), and the company profile
 * (`CompaniesService.update`).
 *
 * The FE mirrors this list in `web/src/lib/permissions.ts` to hide actions a
 * role can't take — that's UX only; this guard is the enforcement.
 */
export const HIRING_WRITE_ROLES: StaffRole[] = ['ADMIN', 'RECRUITER', 'HIRING_MANAGER'];
