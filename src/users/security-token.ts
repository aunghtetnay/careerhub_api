import { createHash, randomBytes } from 'node:crypto';

export const INVITE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
/** Longer than a password reset: nothing is at risk if an unused verify link
 * sits in an inbox for a few days, and expiring it in an hour would strand
 * anyone who signed up and read their mail the next morning. Resend exists
 * for the rest. */
export const VERIFY_TOKEN_TTL_MS = 3 * 24 * 60 * 60 * 1000; // 3 days

export type SecurityToken = {
  /** Emailed to the recipient, never stored. */
  raw: string;
  /** What actually goes in `User.inviteTokenHash`/`resetTokenHash`. */
  hash: string;
  expiresAt: Date;
};

/** Shared by `UsersService`'s invite/resend, forgot-password and verify-email
 * flows, each of which mints a hashed, expiring, single-use token and later
 * has to hash an incoming raw token the same way to look it up — kept in one
 * place so the three can't drift. */
export function generateSecurityToken(ttlMs: number): SecurityToken {
  const raw = randomBytes(32).toString('hex');
  return { raw, hash: hashSecurityToken(raw), expiresAt: new Date(Date.now() + ttlMs) };
}

export function hashSecurityToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}
