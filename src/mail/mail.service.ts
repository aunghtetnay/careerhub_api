import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

export type MailAttachment = {
  filename: string;
  /** UTF-8 text. Base64-encoded on the way out, which is what Resend wants
   * and what keeps CRLF-sensitive formats like iCalendar intact. */
  content: string;
};

export type SendMailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: MailAttachment[];
  /** Where a reply should land. Candidate-facing mail sets this to the
   * company's own support address, so answering an offer or an interview
   * reaches the people who sent it rather than a no-reply mailbox. */
  replyTo?: string;
};

/**
 * Thin wrapper over Resend. `RESEND_API_KEY` unset (the `.env.example`
 * default) means dev/test mode — mail is logged, not sent, the same
 * leave-it-blank convention this app's other optional integrations already
 * use (e.g. Observe's `appKey`/`appSecret`). Nothing else in this app talks
 * to Resend directly; every mail goes through `send()`.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly resend: Resend | null;
  private readonly from: string;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    this.resend = apiKey ? new Resend(apiKey) : null;
    // `onboarding@resend.dev` is Resend's own shared test sender — works
    // immediately with no domain verification, unlike a custom `MAIL_FROM`.
    this.from = this.config.get<string>('MAIL_FROM') ?? 'Career Hub <onboarding@resend.dev>';
  }

  async send(input: SendMailInput): Promise<void> {
    if (!this.resend) {
      const files = input.attachments?.map((file) => file.filename).join(', ');
      this.logger.log(
        `[dev mail — no RESEND_API_KEY configured] To: ${input.to} | Subject: ${input.subject}` +
          `${files ? ` | Attachments: ${files}` : ''}\n${input.text}`,
      );
      return;
    }

    const { error } = await this.resend.emails.send({
      from: this.from,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      ...(input.attachments?.length
        ? {
            attachments: input.attachments.map((file) => ({
              filename: file.filename,
              content: Buffer.from(file.content, 'utf8').toString('base64'),
            })),
          }
        : {}),
    });
    if (error) {
      // Never thrown up to a mutation like `invite`/`resendInvite` — a
      // delivery failure shouldn't undo a DB write that already succeeded,
      // and "Resend invite" already exists as the recovery path. Logged so
      // it isn't silently swallowed.
      this.logger.error(`Failed to send mail to ${input.to}: ${error.message}`);
    }
  }
}
