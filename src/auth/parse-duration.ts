/** The env-configured JWT TTLs are always a single number + unit, e.g. `"15m"`/`"30d"` —
 * this is also the shape `@nestjs/jwt`'s `expiresIn` option expects. */
export type Duration = `${number}${'s' | 'm' | 'h' | 'd'}`;

/** Minimal `"30d"`/`"15m"`-style duration parser — just enough for the env-configured
 * JWT TTLs, which are always this shape. Not a general-purpose duration library. */
export function parseDurationMs(value: Duration): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(value.trim());
  if (!match) throw new Error(`Invalid duration "${value}" — expected e.g. "15m" or "30d".`);

  const amount = Number(match[1]);
  const unitMs = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as 's' | 'm' | 'h' | 'd'];
  return amount * unitMs;
}
