import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthService, type AuthResult } from './auth.service.js';
import type { AuthenticatedUser } from './auth.types.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { AcceptInviteDto } from './dto/accept-invite.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterCandidateDto } from './dto/register-candidate.dto.js';
import { RegisterEmployerDto } from './dto/register-employer.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { parseDurationMs, type Duration } from './parse-duration.js';
import { ThrottleAuth, ThrottleMail, ThrottleSignup } from '../common/throttle.js';

const REFRESH_COOKIE = 'refresh_token';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Post('register')
  @ThrottleSignup()
  async registerCandidate(@Body() dto: RegisterCandidateDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.registerCandidate(dto);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  @Post('register/employer')
  @ThrottleSignup()
  async registerEmployer(@Body() dto: RegisterEmployerDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.registerEmployer(dto);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  @Post('login')
  @ThrottleAuth()
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  @Post('accept-invite')
  @ThrottleAuth()
  @HttpCode(HttpStatus.OK)
  async acceptInvite(@Body() dto: AcceptInviteDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.acceptInvite(dto);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  @Post('forgot-password')
  @ThrottleMail()
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.auth.forgotPassword(dto);
    return { message: 'If an account exists for that email, a reset link has been sent.' };
  }

  @Post('reset-password')
  @ThrottleAuth()
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.resetPassword(dto);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  /** Unauthenticated: the link is usually opened in a browser with no
   * session, and the token is the proof. Returns a fresh token pair so the
   * FE can replace a session still carrying `emailVerified: false`. */
  @Post('verify-email')
  @ThrottleAuth()
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() dto: VerifyEmailDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.verifyEmail(dto);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  /** Guarded, unlike `forgot-password`: taking an address in the body would
   * make this an open mail relay. A no-op for an already-verified account,
   * and it says the same thing either way. */
  @Post('resend-verification')
  @ThrottleMail()
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async resendVerification(@CurrentUser() user: AuthenticatedUser) {
    await this.auth.resendVerification(user.sub);
    return { message: 'If your email still needs confirming, a new link has been sent.' };
  }

  /** Any signed-in user type. Signs out every other session and hands this
   * one a fresh token pair, same response shape as `login`. */
  @Post('change-password')
  @ThrottleAuth()
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.changePassword(user.sub, dto);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string') throw new UnauthorizedException('No refresh token.');

    const result = await this.auth.refresh(token);
    this.setRefreshCookie(res, result.refreshToken);
    return this.toResponseBody(result);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  async logout(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(user.sub);
    res.clearCookie(REFRESH_COOKIE, { path: this.refreshCookiePath() });
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.me(user.sub);
  }

  /** Strips `refreshToken` out of the body — it only ever travels as the httpOnly cookie. */
  private toResponseBody(result: AuthResult) {
    return { accessToken: result.accessToken, user: result.user };
  }

  /** The path the *browser* uses to reach these routes, which is not always
   * `/auth`: behind the production Caddy proxy the SPA calls `/api/auth/*`
   * and Caddy strips `/api`, so a cookie scoped to `/auth` would never be
   * sent back to `/api/auth/refresh` and every reload would sign the user
   * out. Set `REFRESH_COOKIE_PATH=/api/auth` there. */
  private refreshCookiePath(): string {
    return this.config.get<string>('REFRESH_COOKIE_PATH') || '/auth';
  }

  private setRefreshCookie(res: Response, token: string) {
    const ttl = this.config.get<Duration>('JWT_REFRESH_TTL') ?? '30d';
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: this.refreshCookiePath(),
      maxAge: parseDurationMs(ttl),
    });
  }
}
