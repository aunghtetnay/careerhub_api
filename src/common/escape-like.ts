/**
 * Escapes the wildcards in a value destined for a Prisma `contains` filter.
 *
 * Prisma compiles `contains` to SQL `LIKE '%value%'` and passes the value
 * through untouched, so `%` and `_` typed into a search box reach the
 * pattern as wildcards. Searching the public job board for `%` returned
 * every job; `_` matched any single character. Neither is dangerous — the
 * value is still a bound parameter, so this is not an injection — but a
 * search box that ignores what you typed looks broken.
 *
 * The backslash must be escaped first, or escaping the others would
 * double-escape the backslashes this function just added. Postgres uses
 * backslash as LIKE's default escape character, which is what makes this
 * work without an explicit `ESCAPE` clause.
 */
export function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}
