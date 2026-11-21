import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, Max, Min } from 'class-validator';

/** What a caller gets when they ask for nothing. Long enough to be useful on
 * a quiet account, short enough not to be a full scan on a busy one. */
export const DEFAULT_PERIOD_DAYS = 90;
/** Five years. Not a product rule — a ceiling on how much this is allowed to
 * read in one request. "All time" on an account with years of history is a
 * report nobody reads and a query nobody budgeted for. */
export const MAX_PERIOD_DAYS = 1827;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Every analytics window, expressed the same way.
 *
 * **`from`/`to` are absolute instants, resolved by the caller, not named
 * periods resolved here.** "This year" is not a server-side concept: Myanmar
 * is UTC+06:30, so a calendar year computed in UTC starts six and a half
 * hours late and files everyone who applied on the morning of January 1st
 * under the previous year. The browser knows the viewer's timezone and this
 * process does not, so the browser turns "This year" into two instants and
 * sends those. The server then has no timezone to get wrong.
 *
 * Half-open: `from` inclusive, `to` exclusive. Adjacent periods tile without
 * double-counting anything that lands exactly on a boundary.
 */
export class PeriodQueryDto {
  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  /**
   * @deprecated Rolling window in days — superseded by `from`/`to`, which
   * can express a calendar period and this cannot. Still accepted so the
   * currently deployed frontend keeps working; remove once it no longer
   * sends it. Ignored when `from` is given.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(730)
  days?: number;
}

export type ResolvedPeriod = {
  from: Date;
  to: Date;
  /**
   * The same-length window immediately before `from`, for period-over-period
   * comparison.
   *
   * Its length is measured against `min(to, now)`, not `to`. A caller asking
   * for "this year" sends a `to` at the end of December, but only part of
   * that year has happened — comparing eleven elapsed months against a full
   * previous twelve would make every in-progress period look like a decline.
   */
  previousFrom: Date;
  previousTo: Date;
  /** Echoed in responses so a reader never has to work out what the numbers
   * cover from the dates. */
  days: number;
};

export function resolvePeriod(query: PeriodQueryDto, now: Date = new Date()): ResolvedPeriod {
  const to = query.to ? new Date(query.to) : now;
  const from = query.from
    ? new Date(query.from)
    : new Date(to.getTime() - (query.days ?? DEFAULT_PERIOD_DAYS) * DAY_MS);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new BadRequestException('from and to must be valid ISO 8601 timestamps.');
  }
  if (from.getTime() >= to.getTime()) {
    throw new BadRequestException('from must be earlier than to.');
  }

  const spanDays = (to.getTime() - from.getTime()) / DAY_MS;
  if (spanDays > MAX_PERIOD_DAYS) {
    throw new BadRequestException(
      `A reporting period cannot be longer than ${MAX_PERIOD_DAYS} days.`,
    );
  }

  // Only the part of the window that has actually happened can be compared
  // against anything. A future `to` contributes no data, so letting it
  // stretch the comparison window would be measuring against nothing.
  const elapsedTo = Math.min(to.getTime(), now.getTime());
  const elapsed = Math.max(0, elapsedTo - from.getTime());

  return {
    from,
    to,
    previousFrom: new Date(from.getTime() - elapsed),
    previousTo: from,
    days: Math.round(spanDays),
  };
}
