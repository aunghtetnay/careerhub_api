import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { InviteUserDto } from './dto/invite-user.dto.js';
import {
  generateSecurityToken,
  hashSecurityToken,
  INVITE_TOKEN_TTL_MS,
  RESET_TOKEN_TTL_MS,
  VERIFY_TOKEN_TTL_MS,
} from './security-token.js';
import type { QueryUsersDto } from './dto/query-users.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';
import { normalizeEmail } from '../common/normalize-email.js';
import { PLAN_LIMITS, isUnlimited } from '../common/plan-limits.js';

/** Never includes `passwordHash`/`tokenVersion` — this is what a Team and
 * roles list can safely return over HTTP, unlike the raw Prisma row every
 * other resource module's service returns directly. */
export type StaffMember = {
  id: string;
  companyId: string;
  name: string;
  email: string;
  staffRole: User['staffRole'];
  status: User['status'];
  lastLoginAt: Date | null;
  createdAt: Date;
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Case-insensitive, deliberately. New addresses are normalised on write
   * (see `NormalizeEmail`), but rows created before that are stored however
   * they were typed, and a lower-cased `findUnique` would stop finding them —
   * locking those people out while "fixing" the lookup. `mode: 'insensitive'`
   * matches both, so no data migration is needed.
   */
  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: { email: { equals: normalizeEmail(email), mode: 'insensitive' } },
    });
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  /** Bumps `tokenVersion`, invalidating every refresh token issued before now. */
  /** Sets a new password and bumps `tokenVersion` in one write, so every
   * refresh token issued before the change stops working — a changed
   * password should sign out every other device. */
  changePassword(id: string, passwordHash: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
  }

  bumpTokenVersion(id: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { tokenVersion: { increment: 1 } },
    });
  }

  async listStaff(user: AuthenticatedUser, query: QueryUsersDto): Promise<StaffMember[]> {
    const companyId = this.resolveCompanyId(user, query.companyId);
    const staff = await this.prisma.user.findMany({
      where: { companyId, type: 'STAFF' },
      orderBy: { createdAt: 'asc' },
    });
    return staff.map((member) => this.toStaffMember(member));
  }

  async findStaffMember(
    user: AuthenticatedUser,
    id: string,
    companyIdParam?: string,
  ): Promise<StaffMember> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    const member = await this.prisma.user.findFirst({
      where: { id, companyId, type: 'STAFF' },
    });
    if (!member) throw new NotFoundException('Team member not found.');
    return this.toStaffMember(member);
  }

  /**
   * Creates a real `User` row with a password nobody knows (a random value,
   * immediately discarded) rather than a separate "invitation" record — it's
   * structurally identical to any other STAFF row, just not usable until the
   * invitee visits the accept-invite link this sends and sets their own
   * password. `status: 'Invited'` reflects that honestly.
   */
  async invite(user: AuthenticatedUser, dto: InviteUserDto): Promise<StaffMember> {
    const existing = await this.findByEmail(dto.email);
    if (existing) throw new ConflictException('An account with that email already exists.');

    await this.assertSeatAvailable(user.companyId!);

    const passwordHash = await argon2.hash(randomBytes(32).toString('hex'));
    const token = generateSecurityToken(INVITE_TOKEN_TTL_MS);
    const member = await this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        passwordHash,
        type: 'STAFF',
        staffRole: dto.staffRole,
        companyId: user.companyId!,
        status: 'Invited',
        inviteTokenHash: token.hash,
        inviteTokenExpiresAt: token.expiresAt,
      },
    });
    await this.sendInviteEmail(member, token.raw);
    return this.toStaffMember(member);
  }

  /**
   * Seats are metered because `CompanyPlan` previously changed nothing at
   * all — a Starter company could invite an unlimited team.
   *
   * `Invited` counts against the limit: an unaccepted invitation still holds
   * the seat, or a company could invite well past its plan and let the seats
   * fill themselves one acceptance at a time. `Deactivated` does not — that
   * is the whole point of deactivating someone instead of leaving them.
   */
  private async assertSeatAvailable(companyId: string): Promise<void> {
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { plan: true },
    });
    const limit = PLAN_LIMITS[company.plan].seats;
    if (isUnlimited(limit)) return;

    const used = await this.prisma.user.count({
      where: { companyId, type: 'STAFF', status: { in: ['Active', 'Invited'] } },
    });
    if (used >= limit) {
      throw new ForbiddenException(
        `The ${company.plan} plan includes ${limit} team ${limit === 1 ? 'seat' : 'seats'}. Deactivate someone, or upgrade.`,
      );
    }
  }

  /** Rotates a fresh token and re-sends — the old token stops working the
   * moment a new one is generated, since only one hash is stored per user.
   * Only meaningful for a member who hasn't accepted yet. */
  async resendInvite(user: AuthenticatedUser, id: string): Promise<StaffMember> {
    const companyId = this.resolveCompanyId(user, undefined);
    const existing = await this.prisma.user.findFirst({
      where: { id, companyId, type: 'STAFF' },
    });
    if (!existing) throw new NotFoundException('Team member not found.');
    if (existing.status !== 'Invited') {
      throw new BadRequestException('Only invited members can be re-invited.');
    }

    const token = generateSecurityToken(INVITE_TOKEN_TTL_MS);
    const member = await this.prisma.user.update({
      where: { id: existing.id },
      data: { inviteTokenHash: token.hash, inviteTokenExpiresAt: token.expiresAt },
    });
    await this.sendInviteEmail(member, token.raw);
    return this.toStaffMember(member);
  }

  /** Looked up by `AuthService.acceptInvite` — the raw token from the emailed
   * link is hashed the same way `invite`/`resendInvite` hashed it before
   * storing, then matched against `inviteTokenHash` directly (it's
   * `@unique`, so this is a point lookup, not a scan). */
  findByValidInviteToken(rawToken: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: {
        inviteTokenHash: hashSecurityToken(rawToken),
        inviteTokenExpiresAt: { gt: new Date() },
      },
    });
  }

  /** Finalizes an invite: sets the invitee's own password, activates the
   * account, and clears the token so it can't be replayed.
   *
   * Also marks the email verified — accepting an invite means following a
   * high-entropy link that was delivered to that address, which is exactly
   * what `verify-email` proves. Asking an invitee to confirm a second time
   * would be theatre. */
  acceptInvite(id: string, passwordHash: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: {
        passwordHash,
        status: 'Active',
        emailVerifiedAt: new Date(),
        inviteTokenHash: null,
        inviteTokenExpiresAt: null,
      },
    });
  }

  private async sendInviteEmail(member: User, rawToken: string): Promise<void> {
    const origin = this.config.get<string>('CORS_ORIGIN') ?? 'http://localhost:5173';
    const acceptUrl = `${origin}/accept-invite?token=${rawToken}`;
    await this.mail.send({
      to: member.email,
      subject: `You're invited to join Career Hub`,
      text: `Hi ${member.name},\n\nYou've been invited to join your team's Career Hub workspace. Set your password to get started:\n${acceptUrl}\n\nThis link expires in 7 days.`,
      html: `<p>Hi ${member.name},</p><p>You've been invited to join your team's Career Hub workspace. Set your password to get started:</p><p><a href="${acceptUrl}">${acceptUrl}</a></p><p>This link expires in 7 days.</p>`,
    });
  }

  /**
   * Silently does nothing for an unknown email — the caller (`AuthService
   * .forgotPassword`) always reports success either way, so this endpoint
   * can't be used to test which addresses have accounts. Any `User`, not
   * just `STAFF`, can request a reset — password login is shared across
   * every `type`.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.findByEmail(email);
    if (!user) return;

    const token = generateSecurityToken(RESET_TOKEN_TTL_MS);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { resetTokenHash: token.hash, resetTokenExpiresAt: token.expiresAt },
    });
    await this.sendPasswordResetEmail(user, token.raw);
  }

  /** Looked up by `AuthService.resetPassword`, same shape as
   * `findByValidInviteToken`. */
  findByValidResetToken(rawToken: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: {
        resetTokenHash: hashSecurityToken(rawToken),
        resetTokenExpiresAt: { gt: new Date() },
      },
    });
  }

  /** Finalizes a password reset: sets the new password, clears the token so
   * it can't be replayed, and bumps `tokenVersion` to sign out every other
   * session — a reset is itself a signal the old password (and anything
   * issued under it) shouldn't be trusted anymore, the same revocation
   * `update()`'s deactivate path and `logout` already perform elsewhere. */
  resetPassword(id: string, passwordHash: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: {
        passwordHash,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        tokenVersion: { increment: 1 },
      },
    });
  }

  /**
   * Mints a verify token, stores only its hash, and emails the raw one.
   * Called on register and again by "Resend" — rotating the token each time,
   * so only the newest link ever works (one hash per user, same as invite
   * and reset).
   *
   * Never throws: a mail failure must not undo a registration that already
   * succeeded. `MailService.send` logs its own errors and resend is the
   * recovery path.
   */
  async sendVerificationEmail(user: User): Promise<void> {
    const token = generateSecurityToken(VERIFY_TOKEN_TTL_MS);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { verifyTokenHash: token.hash, verifyTokenExpiresAt: token.expiresAt },
    });

    const origin = this.config.get<string>('CORS_ORIGIN') ?? 'http://localhost:5173';
    const verifyUrl = `${origin}/verify-email?token=${token.raw}`;
    await this.mail.send({
      to: user.email,
      subject: 'Confirm your email address',
      text: `Hi ${user.name},\n\nWelcome to Career Hub. Confirm this is your email address to start applying:\n${verifyUrl}\n\nThis link expires in 3 days. If you didn't create an account, you can safely ignore this email.`,
      html: `<p>Hi ${user.name},</p><p>Welcome to Career Hub. Confirm this is your email address to start applying:</p><p><a href="${verifyUrl}">${verifyUrl}</a></p><p>This link expires in 3 days. If you didn't create an account, you can safely ignore this email.</p>`,
    });
  }

  /** Same point-lookup shape as `findByValidInviteToken`. */
  findByValidVerifyToken(rawToken: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: {
        verifyTokenHash: hashSecurityToken(rawToken),
        verifyTokenExpiresAt: { gt: new Date() },
      },
    });
  }

  /** Marks the address confirmed and clears the token so the link can't be
   * replayed. Unlike a password reset this doesn't bump `tokenVersion` —
   * nothing about the account's credentials changed, and signing the person
   * out of the tab they just clicked from would be hostile. */
  markEmailVerified(id: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: {
        emailVerifiedAt: new Date(),
        verifyTokenHash: null,
        verifyTokenExpiresAt: null,
      },
    });
  }

  private async sendPasswordResetEmail(user: User, rawToken: string): Promise<void> {
    const origin = this.config.get<string>('CORS_ORIGIN') ?? 'http://localhost:5173';
    const resetUrl = `${origin}/reset-password?token=${rawToken}`;
    await this.mail.send({
      to: user.email,
      subject: 'Reset your Career Hub password',
      text: `Hi ${user.name},\n\nSomeone requested a password reset for your Career Hub account. If this was you, set a new password:\n${resetUrl}\n\nThis link expires in 1 hour. If you didn't request this, you can safely ignore this email.`,
      html: `<p>Hi ${user.name},</p><p>Someone requested a password reset for your Career Hub account. If this was you, set a new password:</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>This link expires in 1 hour. If you didn't request this, you can safely ignore this email.</p>`,
    });
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateUserDto): Promise<StaffMember> {
    const companyId = this.resolveCompanyId(user, undefined);
    const existing = await this.prisma.user.findFirst({
      where: { id, companyId, type: 'STAFF' },
    });
    if (!existing) throw new NotFoundException('Team member not found.');

    const member = await this.prisma.user.update({
      where: { id: existing.id },
      data: {
        staffRole: dto.staffRole,
        status: dto.status,
        // Deactivating ends every live session immediately — the same
        // revocation `AuthService.logout` already performs, just triggered
        // from Settings → Team instead of the account's own logout button.
        // Not something a client can request directly; it's a side effect
        // of the status transition, not a value the DTO exposes.
        ...(dto.status === 'Deactivated' ? { tokenVersion: { increment: 1 } } : {}),
      },
    });
    return this.toStaffMember(member);
  }

  private toStaffMember(user: User): StaffMember {
    return {
      id: user.id,
      companyId: user.companyId!,
      name: user.name,
      email: user.email,
      staffRole: user.staffRole,
      status: user.status,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
    };
  }

  /** `STAFF` is always forced to their own company — a client can never
   * widen its own scope by passing a different `companyId`. A
   * `PLATFORM_OPERATOR` has no company of its own, so one is required. */
  private resolveCompanyId(user: AuthenticatedUser, queryCompanyId?: string): string {
    if (user.type === 'STAFF') return user.companyId!;
    if (!queryCompanyId) {
      throw new BadRequestException('companyId query parameter is required.');
    }
    return queryCompanyId;
  }
}
