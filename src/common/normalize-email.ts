import { Transform } from 'class-transformer';

/**
 * Trims and lower-cases an email at the DTO boundary.
 *
 * Two findings from the same UAT run share one cause — the address a person
 * types is not the address that was stored. Signing in with the email
 * capitalised returned 401, which phones cause routinely by capitalising the
 * first letter; and `" a@b.com "` was rejected as malformed rather than
 * trimmed. Normalising before validation fixes both, and means every address
 * written from here on is already canonical.
 *
 * Applied to the *account* email only — the login identity. A candidate row's
 * `email` and a demo request's are free-text contact details, not identities,
 * and are deliberately left as typed.
 */
export const NormalizeEmail = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );

/**
 * Same normalisation for code paths that do not go through a DTO.
 * `UsersService.findByEmail` uses it so a caller can never look up a
 * differently-cased address by accident.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
