import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

/** How long before the deadline the candidate is nudged. */
const NUDGE_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Answers the question nothing in this app answered: **what happens if the
 * candidate never responds?**
 *
 * Previously, nothing. An offer stayed `SENT` indefinitely, the requisition
 * stayed notionally filled, and `OfferStatus.EXPIRED` was a value the enum
 * carried and no code ever wrote. A hiring team had no way to tell an offer
 * that was being considered from one that had been ignored for a month.
 *
 * Same standing as the other jobs here: the deadline is the fact, and
 * `respondToOffer` enforces it on every request. This settles the stored
 * status and sends the mail — if it never runs, an expired offer still
 * cannot be accepted.
 */
@Injectable()
export class OffersScheduler {
  private readonly logger = new Logger(OffersScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_8AM, { timeZone: 'Asia/Yangon' })
  async runDaily(): Promise<void> {
    // Nudge before expiring, or an offer lapsing today would be closed
    // without the candidate ever being reminded it was open.
    await this.nudgeExpiringSoon();
    await this.expireLapsed();
  }

  /** "Your offer closes in two days." */
  async nudgeExpiringSoon(): Promise<number> {
    const now = new Date();
    const horizon = new Date(now.getTime() + NUDGE_DAYS * DAY_MS);

    const due = await this.prisma.offer.findMany({
      where: {
        status: 'SENT',
        expiresAt: { gt: now, lte: horizon },
        reminderSentAt: null,
        candidateId: { not: null },
      },
    });

    let sent = 0;
    for (const offer of due) {
      const claimed = await this.prisma.offer.updateMany({
        where: { id: offer.id, reminderSentAt: null },
        data: { reminderSentAt: now },
      });
      if (claimed.count === 0) continue;

      const days = Math.max(
        1,
        Math.ceil((offer.expiresAt!.getTime() - now.getTime()) / DAY_MS),
      );
      await this.notifications.notify({
        userId: await this.recipientOf(offer.candidateId),
        companyId: offer.companyId,
        kind: 'OFFER_EXTENDED',
        title: `Your ${offer.role} offer closes in ${days} day${days === 1 ? '' : 's'}`,
        body: `${offer.role}: this offer is still open and closes on ${offer.expiresAt!.toISOString().slice(0, 10)}. Open your portal to accept or decline it, or reply to the team if you need more time.`,
        link: '/portal/offers',
      });
      sent += 1;
    }

    if (sent > 0) this.logger.log(`Nudged ${sent} candidate(s) about a closing offer.`);
    return sent;
  }

  /** Settles the status past the deadline, and tells both sides. */
  async expireLapsed(): Promise<number> {
    const now = new Date();

    const lapsed = await this.prisma.offer.findMany({
      where: { status: 'SENT', expiresAt: { lte: now } },
      include: { candidate: { select: { companyId: true, name: true } } },
    });

    let expired = 0;
    for (const offer of lapsed) {
      const claimed = await this.prisma.offer.updateMany({
        where: { id: offer.id, status: 'SENT' },
        // Settled by the deadline passing rather than by anyone answering,
        // but settled all the same — an expiry that leaves `decidedAt`
        // null would drop out of every "offers closed this month" count.
        data: { status: 'EXPIRED', decidedAt: offer.decidedAt ?? now },
      });
      if (claimed.count === 0) continue;

      // The candidate, so a missed deadline is not a silent door closing.
      await this.notifications.notify({
        userId: await this.recipientOf(offer.candidateId),
        companyId: offer.companyId,
        kind: 'OFFER_WITHDRAWN',
        title: `Your ${offer.role} offer has closed`,
        body: `${offer.role}: the deadline to respond has passed, so this offer is no longer open. If you are still interested, reach out to the hiring team.`,
        link: '/portal/offers',
      });

      // And the team, because an offer nobody answered is a decision they
      // now have to make — the candidate going quiet is the signal.
      await this.tellTeam(offer.companyId, offer.candidateName, offer.role);
      expired += 1;
    }

    if (expired > 0) this.logger.log(`Expired ${expired} unanswered offer(s).`);
    return expired;
  }

  private async recipientOf(candidateId: string | null): Promise<string | null> {
    if (!candidateId) return null;
    const candidate = await this.prisma.candidate.findUnique({
      where: { id: candidateId },
      select: { userId: true },
    });
    return candidate?.userId ?? null;
  }

  /** Never throws: an unreachable admin must not stop the batch. */
  private async tellTeam(companyId: string, candidateName: string, role: string): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: { companyId, type: 'STAFF', staffRole: 'ADMIN', status: 'Active' },
        select: { email: true, name: true },
      });
      for (const admin of admins) {
        await this.notifications.emailOnly({
          to: admin.email,
          name: admin.name,
          kind: 'OFFER_WITHDRAWN',
          title: `${candidateName} did not respond to their ${role} offer`,
          body: `The deadline passed without an answer, so the offer is now marked Expired. ${candidateName} is still at the Offer stage — decide whether to extend a new offer or close them out.`,
          link: '/admin/offers',
        });
      }
    } catch (error) {
      this.logger.error(`Could not tell the team about an expired offer: ${String(error)}`);
    }
  }
}
