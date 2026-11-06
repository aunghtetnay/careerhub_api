import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import type { AccessTokenPayload, RefreshTokenPayload } from './auth.types.js';
import type { AcceptInviteDto } from './dto/accept-invite.dto.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterCandidateDto } from './dto/register-candidate.dto.js';
import type { RegisterEmployerDto } from './dto/register-employer.dto.js';
import type { ResetPasswordDto } from './dto/reset-password.dto.js';
import type { VerifyEmailDto } from './dto/verify-email.dto.js';
import type { Duration } from './parse-duration.js';

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type AuthResult = AuthTokens & {
  user: {
    id: string;
    name: string;
    email: string;
    type: User['type'];
    companyId: string | null;
    staffRole: User['staffRole'];
    /** Drives the portal's "confirm your email" banner and tells the FE to
     * expect a 403 from Apply. Derived, not stored — `emailVerifiedAt` is
     * the source of truth. */
    emailVerified: boolean;
  };
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async registerCandidate(dto: RegisterCandidateDto): Promise<AuthResult> {
    const existing = await this.users.findByEmail(dto.email);
    if (existing) throw new ConflictException('An account with that email already exists.');

    const passwordHash = await argon2.hash(dto.password);
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        passwordHash,
        type: 'CANDIDATE',
      },
    });

    // Awaited, not fired and forgotten, so a Resend outage is visible in the
    // logs against this request. It can't fail the registration: `send()`
    // swallows and logs its own delivery errors, and the account is already
    // written by this point.
    await this.users.sendVerificationEmail(user);

    return this.buildAuthResult(user);
  }

  async registerEmployer(dto: RegisterEmployerDto): Promise<AuthResult> {
    const [existingUser, existingSlug] = await Promise.all([
      this.users.findByEmail(dto.adminEmail),
      this.prisma.company.findUnique({ where: { careersSlug: dto.careersSlug } }),
    ]);
    if (existingUser) throw new ConflictException('An account with that email already exists.');
    if (existingSlug) throw new ConflictException('That careers URL is already taken.');

    const passwordHash = await argon2.hash(dto.password);

    const user = await this.prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          companyName: dto.companyName,
          careersSlug: dto.careersSlug,
          website: dto.website,
          headquarters: dto.headquarters,
          supportEmail: dto.supportEmail,
          plan: dto.plan,
        },
      });

      // Same 6 canonical rows `prisma/seed.ts` seeds for its own companies —
      // every company gets a full `PipelineStageConfig` set the moment it
      // exists, not just the ones created by the seed script.
      await tx.pipelineStageConfig.createMany({
        data: [
          { companyId: company.id, stage: 'Applied', label: 'Applied', order: 0 },
          { companyId: company.id, stage: 'Screening', label: 'Screening', order: 1 },
          { companyId: company.id, stage: 'Interview', label: 'Interview', order: 2 },
          { companyId: company.id, stage: 'Offer', label: 'Offer', order: 3 },
          { companyId: company.id, stage: 'Hired', label: 'Hired', order: 4 },
          { companyId: company.id, stage: 'Rejected', label: 'Rejected', order: 5 },
        ],
      });

      return tx.user.create({
        data: {
          email: dto.adminEmail,
          name: dto.adminName,
          passwordHash,
          type: 'STAFF',
          staffRole: 'ADMIN',
          companyId: company.id,
        },
      });
    });

    await this.users.sendVerificationEmail(user);

    return this.buildAuthResult(user);
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    const user = await this.users.findByEmail(dto.email);
    if (!user) throw new UnauthorizedException('Incorrect email or password.');

    // Before the password check, and it has to be: an invited account's
    // hash is 32 random bytes nobody was ever told, so this branch is
    // unreachable afterwards. Someone who was invited and goes to the sign-in
    // page instead of the emailed link would otherwise be told their password
    // is wrong, forever, with no way to discover that there is no password
    // yet. The cost is that it confirms the address was invited — the same
    // thing registration already discloses by refusing a duplicate — and it
    // is worth paying to stop stranding every new team member.
    if (user.status === 'Invited') {
      throw new UnauthorizedException(
        'This account has not been set up yet. Use the invitation link we emailed you to choose a password.',
      );
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) throw new UnauthorizedException('Incorrect email or password.');

    if (user.status === 'Deactivated') {
      throw new UnauthorizedException('This account has been deactivated.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return this.buildAuthResult(user);
  }

  /**
   * Finalizes a Settings → Team invite: the invitee sets their own password
   * for the first time, same as `registerCandidate`/`registerEmployer`
   * ending in an immediate session rather than a redirect back to `/login`.
   * `UsersService.findByValidInviteToken` already excludes expired tokens,
   * so an invalid or stale token just looks like "not found" here — no
   * separate "expired" vs. "wrong" distinction, same as a bad password not
   * telling a login attempt which part was incorrect.
   */
  async acceptInvite(dto: AcceptInviteDto): Promise<AuthResult> {
    const user = await this.users.findByValidInviteToken(dto.token);
    if (!user) throw new UnauthorizedException('This invite link is invalid or has expired.');

    const passwordHash = await argon2.hash(dto.password);
    const activated = await this.users.acceptInvite(user.id, passwordHash);
    return this.buildAuthResult(activated);
  }

  /**
   * Always succeeds from the caller's point of view whether or not the
   * email belongs to an account — the real work (and the "nothing to do"
   * case for an unknown email) lives in `UsersService.requestPasswordReset`,
   * kept out of this method so the response here can't be used to test
   * which addresses have accounts.
   */
  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    await this.users.requestPasswordReset(dto.email);
  }

  /**
   * Confirms an address from the emailed link. Unauthenticated on purpose —
   * the link is often opened in a browser that has no session, and the token
   * itself is the proof. An invalid or expired token looks like "not found",
   * same as `acceptInvite` and `resetPassword`.
   *
   * Returns a fresh `AuthResult` so the FE can drop the old, stale
   * `emailVerified: false` session without a second round trip.
   */
  async verifyEmail(dto: VerifyEmailDto): Promise<AuthResult> {
    const user = await this.users.findByValidVerifyToken(dto.token);
    if (!user) {
      throw new UnauthorizedException('This confirmation link is invalid or has expired.');
    }

    const verified = await this.users.markEmailVerified(user.id);
    return this.buildAuthResult(verified);
  }

  /**
   * "Resend" from the portal banner. Requires a session rather than taking
   * an email in the body: an unauthenticated version would be an open mail
   * relay pointed at any address someone cared to type.
   *
   * A no-op for an already-verified account, so a stale tab can't mint
   * tokens against a finished account.
   */
  async resendVerification(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user || user.emailVerifiedAt) return;
    await this.users.sendVerificationEmail(user);
  }

  /**
   * Mirrors `acceptInvite` closely: hash the new password, hand the write
   * to `UsersService`, sign the caller in immediately. An invalid or
   * expired token looks identical to "not found" here too — same reasoning
   * as `acceptInvite`.
   */
  async resetPassword(dto: ResetPasswordDto): Promise<AuthResult> {
    const user = await this.users.findByValidResetToken(dto.token);
    if (!user) throw new UnauthorizedException('This reset link is invalid or has expired.');

    const passwordHash = await argon2.hash(dto.password);
    const updated = await this.users.resetPassword(user.id, passwordHash);
    return this.buildAuthResult(updated);
  }

  /**
   * For a signed-in user who knows their current password (portal Settings).
   * Every other session is signed out via `tokenVersion`; this one gets a
   * fresh token pair straight back, so changing your password never logs
   * you out of the tab you did it from.
   */
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<AuthResult> {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException('Session no longer valid.');

    const currentValid = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!currentValid) throw new BadRequestException('Your current password is incorrect.');
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('Choose a password different from your current one.');
    }

    const passwordHash = await argon2.hash(dto.newPassword);
    const updated = await this.users.changePassword(user.id, passwordHash);
    return this.buildAuthResult(updated);
  }

  /** Also returns the user (not just tokens) — the FE needs it to rehydrate a
   * session after a hard reload without a second round trip. */
  async refresh(refreshToken: string): Promise<AuthResult> {
    let payload: RefreshTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshTokenPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    const user = await this.users.findById(payload.sub);
    if (!user || user.tokenVersion !== payload.tokenVersion) {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    return this.buildAuthResult(user);
  }

  /** For `GET /auth/me` — the access-token guard already proves the session is
   * valid, this just loads the full row so the FE gets more than raw claims. */
  async me(userId: string): Promise<AuthResult['user']> {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException('Session no longer valid.');
    return this.toUserSummary(user);
  }

  /** Bumps `tokenVersion`, invalidating every refresh token issued before now. */
  async logout(userId: string): Promise<void> {
    await this.users.bumpTokenVersion(userId);
  }

  private async buildAuthResult(user: User): Promise<AuthResult> {
    const tokens = await this.issueTokens(user);
    return { ...tokens, user: this.toUserSummary(user) };
  }

  private toUserSummary(user: User): AuthResult['user'] {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      type: user.type,
      companyId: user.companyId,
      staffRole: user.staffRole,
      emailVerified: user.emailVerifiedAt !== null,
    };
  }

  private async issueTokens(user: User): Promise<AuthTokens> {
    const accessPayload: AccessTokenPayload = {
      sub: user.id,
      type: user.type,
      ...(user.type === 'STAFF' && user.companyId && user.staffRole
        ? { companyId: user.companyId, staffRole: user.staffRole }
        : {}),
    };
    const refreshPayload: RefreshTokenPayload = {
      sub: user.id,
      tokenVersion: user.tokenVersion,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(accessPayload, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.config.get<Duration>('JWT_ACCESS_TTL') ?? '15m',
      }),
      this.jwt.signAsync(refreshPayload, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.config.get<Duration>('JWT_REFRESH_TTL') ?? '30d',
      }),
    ]);

    return { accessToken, refreshToken };
  }
}
