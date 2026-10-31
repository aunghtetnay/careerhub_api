import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Company } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';

/** How far ahead of expiry the warning goes out. Long enough to arrange a
 * renewal, short enough that it is still the current concern. */
const NOTICE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Keeps companies informed about their own membership lapsing, and tidies
 * the stored status after the fact.
 *
 * **This job is not the source of truth and must never become it.**
 * `ActiveMembershipGuard` derives access from the expiry date on every
 * request, so a membership is over the moment its date passes whether or
 * not this has run. If the job fails, is paused, or is missing from a new
 * environment, access stays correct and only the emails are lost — which is
 * the right way round. Writing `membershipStatus` here is housekeeping, so
 * the admin list and the operator's screens show the settled value.
 *
 * Every claim below is a compare-and-set, so two instances running this
 * cron cannot both email the same company. Today there is one container;
 * that is a deployment detail, not something to depend on.
 */
@Injectable()
export class MembershipScheduler {
  private readonly logger = new Logger(MembershipScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Once a day rather than hourly: this sends email to customers, and the
   * precision that buys is not worth the risk of a bug mailing them twelve
   * times. Runs early enough to land before a working day in Yangon.
   */
  @Cron(CronExpression.EVERY_DAY_AT_8AM, { timeZone: 'Asia/Yangon' })
  async runDaily(): Promise<void> {
    // Order matters: warn first, then expire. The other way round, a
    // membership lapsing today would be expired before it was ever warned
    // about.
    await this.warnExpiringSoon();
    await this.expireLapsed();
  }

  /** "Your membership ends in a few days." Sent once per term. */
  async warnExpiringSoon(): Promise<number> {
    const now = new Date();
    const horizon = new Date(now.getTime() + NOTICE_DAYS * DAY_MS);

    const due = await this.prisma.company.findMany({
      where: {
        membershipStatus: 'ACTIVE',
        membershipExpiresAt: { gt: now, lte: horizon },
        membershipExpiryNoticeAt: null,
      },
    });

    let sent = 0;
    for (const company of due) {
      // The claim. A second instance running the same minute finds the row
      // already stamped and skips it, so nobody is emailed twice.
      const claimed = await this.prisma.company.updateMany({
        where: { id: company.id, membershipExpiryNoticeAt: null },
        data: { membershipExpiryNoticeAt: now },
      });
      if (claimed.count === 0) continue;

      const days = Math.max(
        1,
        Math.ceil((company.membershipExpiresAt!.getTime() - now.getTime()) / DAY_MS),
      );
      await this.emailAdmins(company, {
        subject: `Your Career Hub membership ends in ${days} day${days === 1 ? '' : 's'}`,
        lines: [
          `Your Career Hub membership for ${company.companyName} ends on ${company.membershipExpiresAt!.toDateString()}.`,
          '',
          'When it does, your team loses access to the recruiting modules until it is renewed. Your jobs, candidates and history are kept.',
          '',
          'To renew, open Settings → Membership and choose a plan, or reply to this email.',
        ],
      });
      sent += 1;
    }

    if (sent > 0) this.logger.log(`Sent ${sent} membership expiry notice(s).`);
    return sent;
  }

  /** Settles the stored status for memberships whose date has passed, and
   * tells them. */
  async expireLapsed(): Promise<number> {
    const now = new Date();

    const lapsed = await this.prisma.company.findMany({
      where: { membershipStatus: 'ACTIVE', membershipExpiresAt: { lte: now } },
    });

    let expired = 0;
    for (const company of lapsed) {
      // Same compare-and-set: whoever flips the row owns the email.
      const claimed = await this.prisma.company.updateMany({
        where: { id: company.id, membershipStatus: 'ACTIVE' },
        data: { membershipStatus: 'EXPIRED', activePlan: null },
      });
      if (claimed.count === 0) continue;

      await this.emailAdmins(company, {
        subject: `Your Career Hub membership has expired`,
        lines: [
          `The Career Hub membership for ${company.companyName} expired on ${company.membershipExpiresAt!.toDateString()}.`,
          '',
          'Your team can still sign in, and nothing has been deleted — your jobs, candidates and hiring history are all kept. The recruiting modules stay locked until a new membership is activated.',
          '',
          'To renew, open Settings → Membership and choose a plan.',
        ],
      });
      expired += 1;
    }

    if (expired > 0) this.logger.log(`Expired ${expired} lapsed membership(s).`);
    return expired;
  }

  /**
   * Mails the company's own admins — the people who can actually act on it.
   * Never throws: this runs unattended, and a bounced address must not stop
   * the rest of the batch.
   */
  private async emailAdmins(
    company: Company,
    message: { subject: string; lines: string[] },
  ): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: { companyId: company.id, type: 'STAFF', staffRole: 'ADMIN', status: 'Active' },
        select: { email: true, name: true },
      });

      if (admins.length === 0) {
        // Worth a line: a company with no reachable admin cannot renew
        // itself, and sales needs to know that rather than wonder why
        // nobody replied.
        this.logger.warn(
          `${company.companyName} (${company.id}) has no active admin to notify about its membership.`,
        );
        return;
      }

      const origin = this.config.get<string>('CORS_ORIGIN') ?? 'http://localhost:5173';
      for (const admin of admins) {
        const text = [`Hi ${admin.name},`, '', ...message.lines, '', `${origin}/admin/settings?section=membership`].join('\n');
        await this.mail.send({
          to: admin.email,
          subject: message.subject,
          text,
          html: text
            .split('\n')
            .map((line) => (line === '' ? '<p></p>' : `<p>${escapeHtml(line)}</p>`))
            .join(''),
        });
      }
    } catch (error) {
      this.logger.error(
        `Could not notify ${company.companyName} (${company.id}) about its membership: ${String(error)}`,
      );
    }
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
