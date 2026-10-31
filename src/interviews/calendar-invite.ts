import type { Interview } from '@prisma/client';

/**
 * An iCalendar (RFC 5545) VEVENT for an interview, attached to the mail the
 * candidate already receives.
 *
 * Before this, an interview was emailed once as prose and never appeared in
 * anyone's calendar — which is how people miss interviews they fully
 * intended to attend.
 *
 * Three details are what make this work rather than merely exist:
 *
 * - **`UID` is stable per interview.** A reschedule must update the entry
 *   the candidate already has, not add a second one next to it. A fresh UID
 *   per email would leave an inbox full of contradictory events.
 * - **`SEQUENCE` increases with every send.** Calendar clients ignore an
 *   update whose sequence has not advanced, so without this a reschedule
 *   would be silently dropped by the very clients it is aimed at.
 * - **`METHOD:CANCEL` plus `STATUS:CANCELLED`** removes the entry. Sending
 *   a cancellation as a normal update leaves it sitting in the calendar.
 */
export type InviteMethod = 'REQUEST' | 'CANCEL';

const CRLF = '\r\n';

function stamp(date: Date): string {
  // UTC basic format: 20260930T143000Z. Everything is emitted in UTC so no
  // VTIMEZONE block is needed and no client has to guess an offset.
  return `${date.toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
}

/**
 * Escapes the characters iCalendar treats as structure. Without this a
 * comma or a semicolon in a job title silently truncates the line and the
 * event lands with a mangled summary.
 */
function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

/** RFC 5545 caps a line at 75 octets; longer lines must be folded with a
 * leading space on the continuation. Long job titles hit this routinely. */
function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  let rest = line.slice(75);
  while (rest.length > 74) {
    parts.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  if (rest) parts.push(` ${rest}`);
  return parts.join(CRLF);
}

export function buildInterviewInvite(input: {
  interview: Pick<
    Interview,
    'id' | 'scheduledAt' | 'durationMins' | 'role' | 'panel' | 'meetingLink' | 'location'
  >;
  companyName: string;
  candidateName: string;
  candidateEmail: string;
  organizerEmail: string;
  method: InviteMethod;
  /** Must increase across sends for the same interview. */
  sequence: number;
  description: string;
}): { filename: string; content: string } {
  const { interview, companyName, candidateName, candidateEmail, organizerEmail } = input;
  const start = interview.scheduledAt;
  const end = new Date(start.getTime() + interview.durationMins * 60_000);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Career Hub//Interviews//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${input.method}`,
    'BEGIN:VEVENT',
    // Domain-shaped so clients treat it as globally unique, and derived
    // from the row id so it is the same on every send for this interview.
    `UID:interview-${interview.id}@careerhub`,
    `SEQUENCE:${input.sequence}`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${escapeText(`${interview.role} interview — ${companyName}`)}`,
    `DESCRIPTION:${escapeText(input.description)}`,
    // Without these the calendar entry says when and not where, which is
    // worse than no entry at all: it looks complete. `LOCATION` is what
    // every client renders under the title, and Google and Outlook both
    // turn a URL there into a join button. `URL` is the standard property
    // for the same thing, and clients that read it prefer it.
    ...(interview.meetingLink
      ? [`LOCATION:${escapeText(interview.meetingLink)}`, `URL:${escapeText(interview.meetingLink)}`]
      : interview.location
        ? [`LOCATION:${escapeText(interview.location)}`]
        : []),
    `ORGANIZER;CN=${escapeText(companyName)}:mailto:${organizerEmail}`,
    `ATTENDEE;CN=${escapeText(candidateName)};RSVP=TRUE:mailto:${candidateEmail}`,
    `STATUS:${input.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return {
    filename: 'interview.ics',
    content: lines.map(fold).join(CRLF) + CRLF,
  };
}
