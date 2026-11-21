import { BadRequestException } from '@nestjs/common';
import { DEFAULT_PERIOD_DAYS, MAX_PERIOD_DAYS, resolvePeriod } from './period.dto.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A fixed "now" so nothing here depends on when it runs. Deliberately
 * mid-year and mid-day: a bug that only shows up at a boundary should not be
 * hidden by a tidy instant. */
const NOW = new Date('2026-11-22T09:30:00.000Z');

describe('resolvePeriod', () => {
  it('defaults to a rolling window ending now', () => {
    const period = resolvePeriod({}, NOW);
    expect(period.to).toEqual(NOW);
    expect(period.days).toBe(DEFAULT_PERIOD_DAYS);
    expect(period.from).toEqual(new Date(NOW.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS));
  });

  it('still honours the deprecated days parameter', () => {
    // The deployed frontend sends this and nothing else. It has to keep
    // meaning what it meant until that frontend stops sending it.
    const period = resolvePeriod({ days: 30 }, NOW);
    expect(period.days).toBe(30);
    expect(period.from).toEqual(new Date(NOW.getTime() - 30 * DAY_MS));
  });

  it('prefers explicit instants over days', () => {
    const period = resolvePeriod(
      { from: '2026-01-01T00:00:00.000Z', to: '2026-04-01T00:00:00.000Z', days: 30 },
      NOW,
    );
    expect(period.from.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(period.days).toBe(90);
  });

  /**
   * The timezone case this contract exists for. Myanmar is UTC+06:30, so
   * the local start of 2026 is 17:30 UTC on the 31st of December. A caller
   * sending that instant must get that instant back — any server-side
   * rounding to a UTC day would file everyone who applied on the morning of
   * January 1st under the previous year.
   */
  it('preserves a non-UTC midnight exactly', () => {
    const period = resolvePeriod({ from: '2025-12-31T17:30:00.000Z' }, NOW);
    expect(period.from.toISOString()).toBe('2025-12-31T17:30:00.000Z');
  });

  describe('the previous period', () => {
    /**
     * Equal length, not the previous *calendar* period — and for quarters
     * those differ. Q2 is 91 days, Q1 2026 is 90, so the window before Q2
     * reaches a day back into December rather than landing on Q1's first
     * day. That is the intended reading: a comparison is only fair if both
     * sides are the same number of days long.
     */
    it('is the same length, immediately before', () => {
      const period = resolvePeriod(
        { from: '2026-04-01T00:00:00.000Z', to: '2026-07-01T00:00:00.000Z' },
        NOW,
      );
      expect(period.days).toBe(91);
      expect(period.previousTo).toEqual(period.from);
      expect(period.previousFrom.toISOString()).toBe('2025-12-31T00:00:00.000Z');
    });

    /**
     * The in-progress case, and the reason the length is measured against
     * `min(to, now)`. "This year" runs to the 31st of December, but only
     * eleven months of it have happened. Comparing those eleven months
     * against a full previous twelve would show a decline on every metric
     * for every account, all year, purely as an artefact.
     */
    it('covers only the elapsed part of an unfinished period', () => {
      const period = resolvePeriod(
        { from: '2026-01-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' },
        NOW,
      );
      const elapsed = NOW.getTime() - period.from.getTime();
      expect(period.previousTo).toEqual(period.from);
      expect(period.previousFrom.getTime()).toBe(period.from.getTime() - elapsed);
      // Which is to say: the 325 days of 2026 that have happened, against
      // the 325 days before them — not against the whole of 2025.
      expect(period.previousFrom.toISOString()).toBe('2025-02-09T14:30:00.000Z');
    });

    it('is empty when the whole period is still in the future', () => {
      const period = resolvePeriod(
        { from: '2027-01-01T00:00:00.000Z', to: '2027-02-01T00:00:00.000Z' },
        NOW,
      );
      expect(period.previousFrom).toEqual(period.previousTo);
    });
  });

  describe('refuses', () => {
    it('a backwards range', () => {
      expect(() =>
        resolvePeriod({ from: '2026-07-01T00:00:00.000Z', to: '2026-04-01T00:00:00.000Z' }, NOW),
      ).toThrow(BadRequestException);
    });

    it('a zero-length range', () => {
      const instant = '2026-07-01T00:00:00.000Z';
      expect(() => resolvePeriod({ from: instant, to: instant }, NOW)).toThrow(BadRequestException);
    });

    it('a range longer than the ceiling', () => {
      const to = new Date(NOW.getTime() + DAY_MS);
      const from = new Date(to.getTime() - (MAX_PERIOD_DAYS + 1) * DAY_MS);
      expect(() =>
        resolvePeriod({ from: from.toISOString(), to: to.toISOString() }, NOW),
      ).toThrow(BadRequestException);
    });

    it('an unparseable instant', () => {
      // `@IsISO8601()` catches most of these at the edge, but "2026-02-31"
      // is a well-formed date that does not exist.
      expect(() => resolvePeriod({ from: 'not-a-date' }, NOW)).toThrow(BadRequestException);
    });
  });
});
