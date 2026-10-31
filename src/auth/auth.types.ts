import type { StaffRole, UserType } from '@prisma/client';

/** Access-token JWT payload. `companyId`/`staffRole` are only set when `type = STAFF`. */
export type AccessTokenPayload = {
  sub: string;
  type: UserType;
  companyId?: string;
  staffRole?: StaffRole;
};

/** Refresh-token JWT payload — carries `tokenVersion` so it can be checked for revocation. */
export type RefreshTokenPayload = {
  sub: string;
  tokenVersion: number;
};

/** Shape of `req.user` once `JwtAuthGuard` has run. */
export type AuthenticatedUser = AccessTokenPayload;
