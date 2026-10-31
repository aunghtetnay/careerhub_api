import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Notification, NotificationKind } from '@prisma/client';
import { MailService, type MailAttachment } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type NotifyInput = {
  /** The recipient's `User.id`. A null/undefined caller value is a no-op —
   * an HR-added candidate has no portal login to notify. */
  userId: string | null | undefined;
  kind: NotificationKind;
  title: string;
  /** One or two plain sentences. Used verbatim as the in-app body and as the
   * email's own paragraph, so it must read on its own without the subject. */
  body: string;
  /** Portal path the notification opens, e.g. `/portal/interviews`. */
  link?: string;
  /**
   * Skips the email and writes only the in-app row.
   *
   * For a change the candidate should be able to see if they look, but
   * which does not warrant landing in their inbox — a stage moving to
   * `Offer` is the clearest case: the offer email follows seconds later
   * and says something actionable, where "your application moved to Offer"
   * says nothing they can act on.
   */
  inAppOnly?: boolean;
  /**
   * The company this is about, used only to set the email's reply-to.
   *
   * Without it everything came from the Career Hub sender with no route
   * back to anyone — including an offer nudge whose own text says "reply
   * to the team if you need more time". A candidate who wants to ask about
   * a start date has to accept, decline, or go and find an address.
   */
  companyId?: string;
  /** An explicit reply-to, where the right address is not the company's —
   * "your offer was accepted" should reply to the candidate, not to the
   * support inbox the recipient already works in. Wins over `companyId`. */
  replyTo?: string;
  /** Goes on the email only — there is nothing to attach to an in-app row.
   * Used for the interview `.ics`, so the round lands in a calendar rather
   * than only in an inbox. */
  attachments?: MailAttachment[];
};

/** `notify()`'s input for a recipient with no `User` row — addressed by the
 * email/name on their `Candidate` row instead. */
export type EmailOnlyInput = Omit<NotifyInput, 'userId'> & { to: string; name: string };

/**
 * One call — `notify()` — writes the in-app row AND sends the email for the
 * same event, so a caller can never ship one without the other.
 *
 * Deliberately never throws into its caller. A notification is a side effect
 * of an action that has already succeeded: an interview that was rescheduled
 * must not un-reschedule because Resend was down or the row hit a constraint.
 * Failures are logged and swallowed; the action's own response is unaffected.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly appOrigin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {
    this.appOrigin = this.config.get<string>('APP_ORIGIN') ?? 'http://localhost:5173';
  }

  async notify(input: NotifyInput): Promise<void> {
    if (!input.userId) return;

    try {
      const user = await this.prisma.user.findUnique({
        where: { id: input.userId },
        select: { id: true, email: true, name: true, emailNotifications: true },
      });
      if (!user) return;

      await this.prisma.notification.create({
        data: {
          userId: user.id,
          kind: input.kind,
          title: input.title,
          body: input.body,
          link: input.link ?? null,
        },
      });

      // Portal Settings → "Email me about updates". The in-app row above is
      // written regardless — turning email off never hides an update.
      if (!user.emailNotifications) return;
      if (input.inAppOnly) return;

      await this.mail.send({
        to: user.email,
        subject: input.title,
        text: this.plainText(user.name, input),
        html: this.html(user.name, input),
        attachments: input.attachments,
        replyTo: await this.replyToFor(input),
      });
    } catch (error) {
      this.logger.error(
        `Could not notify user ${input.userId} about ${input.kind}: ${String(error)}`,
      );
    }
  }

  /** Same email as `notify()`, minus the in-app row — for an HR-added
   * candidate, who has no portal login to show a notification to but still
   * has an email address on their `Candidate` row. Same never-throw contract. */
  async emailOnly(input: EmailOnlyInput): Promise<void> {
    try {
      await this.mail.send({
        to: input.to,
        subject: input.title,
        text: this.plainText(input.name, input),
        html: this.html(input.name, input),
        attachments: input.attachments,
        replyTo: await this.replyToFor(input),
      });
    } catch (error) {
      this.logger.error(`Could not email a portal-less candidate about ${input.kind}: ${String(error)}`);
    }
  }

  list(userId: string): Promise<Notification[]> {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      // The portal's panel shows a recent window, not an archive — nothing
      // in the product pages further back than this.
      take: 50,
    });
  }

  unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  async markRead(userId: string, id: string): Promise<Notification> {
    // Scoped by `userId` so one candidate can never mark another's read.
    const existing = await this.prisma.notification.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException('Notification not found.');
    if (existing.readAt) return existing;

    return this.prisma.notification.update({
      where: { id: existing.id },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  /** Names the destination rather than describing the app. */
  private callToAction(link?: string): string {
    if (!link) return 'Open Career Hub';
    if (link.startsWith('/portal/offers')) return 'View your offer';
    if (link.startsWith('/portal/interviews')) return 'View your interview';
    if (link.startsWith('/portal/applications')) return 'View your application';
    if (link.startsWith('/admin/candidates')) return 'Open the pipeline';
    if (link.startsWith('/admin/offers')) return 'Open offers';
    if (link.startsWith('/admin/settings')) return 'Open settings';
    return 'Open Career Hub';
  }

  private url(link?: string): string {
    return link ? `${this.appOrigin}${link}` : `${this.appOrigin}/portal`;
  }

  private plainText(name: string, input: Pick<NotifyInput, 'body' | 'link'>): string {
    return [
      `Hi ${name},`,
      '',
      input.body,
      '',
      `Open your portal: ${this.url(input.link)}`,
      '',
      '— Career Hub',
    ].join('\n');
  }

  /**
   * The company's own support address, which registration already collects
   * and nothing was using. Undefined is fine — the mail simply goes out
   * with no reply-to, exactly as before.
   */
  private async replyToFor(input: NotifyInput | EmailOnlyInput): Promise<string | undefined> {
    if (input.replyTo) return input.replyTo;
    const companyId = input.companyId;
    if (!companyId) return undefined;
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { supportEmail: true },
    });
    return company?.supportEmail ?? undefined;
  }

  private html(name: string, input: Pick<NotifyInput, 'body' | 'link'>): string {
    const escape = (value: string) =>
      value.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

    // The call to action used to read "Open your portal" on every email,
    // including the one telling someone they got the job. A button that
    // does not name what is behind it is the same button every time, and
    // the reader stops reading it.
    const cta = this.callToAction(input.link);

    return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.6;color:#141b1c;max-width:560px">
  <p>Hi ${escape(name)},</p>
  <p>${escape(input.body)}</p>
  <p><a href="${escape(this.url(input.link))}" style="display:inline-block;padding:10px 16px;background:#0e5b5f;color:#fff;border-radius:6px;text-decoration:none;font-weight:600">${escape(cta)}</a></p>
  <p style="color:#5a6769;font-size:13px;border-top:1px solid #dce4e3;padding-top:12px;margin-top:20px">Career Hub</p>
</div>`;
  }
}
