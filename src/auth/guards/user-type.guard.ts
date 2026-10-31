import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserType } from '@prisma/client';
import type { Request } from 'express';
import { REQUIRE_TYPE_KEY } from '../decorators/require-type.decorator.js';
import type { AuthenticatedUser } from '../auth.types.js';

/** Runs after `JwtAuthGuard` — reads `@RequireType(...)` metadata and checks
 * `req.user.type` against it. No metadata means no restriction. */
@Injectable()
export class UserTypeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredTypes = this.reflector.getAllAndOverride<UserType[] | undefined>(
      REQUIRE_TYPE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredTypes || requiredTypes.length === 0) return true;

    const request = context.switchToHttp().getRequest<Request & { user: AuthenticatedUser }>();
    return requiredTypes.includes(request.user.type);
  }
}
