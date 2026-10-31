import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service.js';
import { InterviewsService } from './interviews.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The day-before interview reminder.
 *
 * The calendar invite from M58/M59 covers anyone who accepted it into a
 * calendar they actually watch. This is for everyone else — and for the
 * common case of an interview booked three weeks ago and forgotten.
 *
 * Same standing as the membership job: **this is a notification, never a
 * source of truth.** Nothing about the interview depends on it having run.
 */
@Injectable()
export class InterviewsScheduler {
  private readonly logger = new Logger(InterviewsScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly interviews: InterviewsService,
  ) {}

  /**
   * Daily rather than hourly, matching the membership job and for the same
   * reason — this mails candidates, and the precision hourly would buy is
   * not worth the risk of a bug sending twelve.
   *
   * Running at 08:00 Yangon means an interview at 09:00 tomorrow is
   * reminded about with a day's notice, and one at 09:00 *today* is not
   * reminded at all, which is correct: a reminder that lands an hour before
   * is a surprise, not a reminder.
   */
  @Cron(CronExpression.EVERY_DAY_AT_8AM, { timeZone: 'Asia/Yangon' })
  async runDaily(): Promise<void> {
    await this.remindTomorrow();
  }

  async remindTomorrow(): Promise<number> {
    const now = new Date();
    const horizon = new Date(now.getTime() + DAY_MS);

    const due = await this.prisma.interview.findMany({
      where: {
        status: 'SCHEDULED',
        // Strictly ahead of now, so an interview that has already started
        // is never "reminded" about.
        scheduledAt: { gt: now, lte: horizon },
        reminderSentAt: null,
        // Nobody to remind otherwise — an interview with no linked
        // candidate has no address on file.
        candidateId: { not: null },
      },
    });

    let sent = 0;
    for (const interview of due) {
      // Compare-and-set, same as the membership job: whoever stamps the row
      // owns the send, so two instances cannot both remind the same person.
      const claimed = await this.prisma.interview.updateMany({
        where: { id: interview.id, reminderSentAt: null },
        data: { reminderSentAt: now },
      });
      if (claimed.count === 0) continue;

      try {
        await this.interviews.sendReminder(interview.id);
        sent += 1;
      } catch (error) {
        // Logged, not rethrown: this runs unattended and one bad row must
        // not stop the rest of the batch.
        this.logger.error(`Could not remind about interview ${interview.id}: ${String(error)}`);
      }
    }

    if (sent > 0) this.logger.log(`Sent ${sent} interview reminder(s).`);
    return sent;
  }
}
