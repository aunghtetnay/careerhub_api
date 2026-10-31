import type { CompanyPlan } from '@prisma/client';

/**
 * `CompanyPlan` has existed since the first migration and changed nothing —
 * a Starter company could post unlimited jobs and invite unlimited staff.
 * These are the two levers that actually cost the platform money, and the
 * two every ATS meters.
 *
 * `Infinity` rather than a large number for Enterprise: a sentinel like
 * 999999 eventually shows up in a UI as "999999 seats remaining", and a
 * comparison against it is indistinguishable from a real limit in code that
 * has to decide whether to show a quota at all.
 */
export type PlanLimits = {
  /** Jobs in `Open` status at once. Drafts, paused and closed jobs are free
   * — they cost nothing and are not in front of candidates. */
  openJobs: number;
  /** `STAFF` accounts, counting invitations that haven't been accepted: an
   * unaccepted invite still reserves the seat, or a company could invite
   * past its limit and let the seats fill themselves. */
  seats: number;
};

export const PLAN_LIMITS: Record<CompanyPlan, PlanLimits> = {
  Starter: { openJobs: 3, seats: 3 },
  Growth: { openJobs: 15, seats: 15 },
  Enterprise: { openJobs: Infinity, seats: Infinity },
};

export function isUnlimited(limit: number): boolean {
  return !Number.isFinite(limit);
}

/**
 * What a plan looks like on the membership page.
 *
 * ⚠️ **PRICING AND COPY ARE PLACEHOLDERS.** No real prices, plan names or
 * feature lists were supplied. Everything below marked as such is invented
 * to give the screen something concrete to render and is meant to be
 * replaced — nothing in the app branches on a price or a feature string, so
 * editing this object is the whole job. The *limits* above are real and are
 * enforced; only the presentation here is provisional.
 *
 * Built on the existing `CompanyPlan` enum rather than a new plan table.
 * There were already exactly three plans with enforced quotas; a second plan
 * concept would have meant two sources of truth for "which plan is this
 * company on", and they would have drifted.
 */
export type PlanOption = {
  id: CompanyPlan;
  name: string;
  description: string;
  /** Whole currency units. Null means "talk to us" rather than free. */
  price: number | null;
  currency: string;
  /** e.g. 'month'. Null alongside a null price. */
  billingPeriod: string | null;
  features: string[];
  /** At most one. Drives the "Recommended" ribbon. */
  recommended?: boolean;
};

export const PLAN_CATALOGUE: PlanOption[] = [
  {
    id: 'Starter',
    name: 'Starter', // PLACEHOLDER
    description: 'For a first hire or two, with the essentials in place.', // PLACEHOLDER
    price: 0, // PLACEHOLDER
    currency: 'MMK', // PLACEHOLDER
    billingPeriod: 'month', // PLACEHOLDER
    features: [
      `${PLAN_LIMITS.Starter.openJobs} open jobs at a time`,
      `${PLAN_LIMITS.Starter.seats} team seats`,
      'Full candidate pipeline and interview scheduling',
      'Email support', // PLACEHOLDER
    ],
  },
  {
    id: 'Growth',
    name: 'Growth', // PLACEHOLDER
    description: 'For a team hiring continuously across several roles.', // PLACEHOLDER
    price: 0, // PLACEHOLDER
    currency: 'MMK', // PLACEHOLDER
    billingPeriod: 'month', // PLACEHOLDER
    features: [
      `${PLAN_LIMITS.Growth.openJobs} open jobs at a time`,
      `${PLAN_LIMITS.Growth.seats} team seats`,
      'Everything in Starter',
      'Hiring analytics and funnel reporting',
      'Priority support', // PLACEHOLDER
    ],
    recommended: true,
  },
  {
    id: 'Enterprise',
    name: 'Enterprise', // PLACEHOLDER
    description: 'For high-volume hiring with no ceiling on roles or seats.', // PLACEHOLDER
    price: null, // PLACEHOLDER — "contact us"
    currency: 'MMK',
    billingPeriod: null,
    features: [
      'Unlimited open jobs',
      'Unlimited team seats',
      'Everything in Growth',
      'Dedicated account manager', // PLACEHOLDER
    ],
  },
];

/** Guards against a plan id that is not in the catalogue — the request DTO
 * validates against the enum, and this against what is actually on sale. */
export function findPlan(id: CompanyPlan): PlanOption | undefined {
  return PLAN_CATALOGUE.find((plan) => plan.id === id);
}
