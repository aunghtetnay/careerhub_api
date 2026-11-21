import type { OfferStatus } from '@prisma/client';

/**
 * The statuses that mean the offer is over, however it ended.
 *
 * One definition, shared by the three places an offer can reach one: the
 * recruiter editing it, the candidate answering it in the portal, and the
 * nightly job settling the ones nobody answered. Three copies of this set
 * would eventually disagree, and the disagreement would show up as an
 * offer that is finished but has no `decidedAt` — invisible until a report
 * quietly undercounts.
 */
export const SETTLED_OFFER_STATUSES = [
  'ACCEPTED',
  'DECLINED',
  'EXPIRED',
  'WITHDRAWN',
] as const satisfies readonly OfferStatus[];

export function isSettledOfferStatus(status: OfferStatus): boolean {
  return (SETTLED_OFFER_STATUSES as readonly OfferStatus[]).includes(status);
}

/**
 * The `sentAt`/`decidedAt` to write for a transition, or `{}` when the
 * status did not move into one of those points.
 *
 * Both are written once and never overwritten — `sentAt` is when the
 * candidate first saw it, and re-sending a withdrawn offer does not change
 * when the first one went out. A caller that has already recorded the
 * timestamp passes it in `current` so a re-entry is a no-op.
 */
export function offerTimestamps(
  next: OfferStatus,
  previous: OfferStatus,
  current: { sentAt: Date | null; decidedAt: Date | null },
  now: Date = new Date(),
): { sentAt?: Date; decidedAt?: Date } {
  if (next === previous) return {};
  const data: { sentAt?: Date; decidedAt?: Date } = {};
  if (next === 'SENT' && !current.sentAt) data.sentAt = now;
  if (isSettledOfferStatus(next) && !current.decidedAt) data.decidedAt = now;
  return data;
}
