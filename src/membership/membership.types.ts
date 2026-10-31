import type { CompanyPlan, MembershipStatus } from '@prisma/client';

/** What every membership screen renders from. Derived, never stored as-is —
 * see `MembershipService.effectiveStatus` for why the stored status alone is
 * not trusted. */
export type MembershipView = {
  status: MembershipStatus;
  /** True once the company has ever been ACTIVE. Drives the difference
   * between a first-time pitch and a renewal, which is the whole reason
   * `EXPIRED` is a separate state from `NEVER_MEMBER`. */
  hasBeenMember: boolean;
  activePlan: CompanyPlan | null;
  requestedPlan: CompanyPlan | null;
  requestedAt: string | null;
  activatedAt: string | null;
  expiresAt: string | null;
  /** Whether the recruiting modules are usable right now. The single value
   * the client should branch on, so the client never has to re-implement
   * the state machine. */
  canAccessPlatform: boolean;
};
