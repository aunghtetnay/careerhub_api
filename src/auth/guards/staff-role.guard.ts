import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { StaffRole } from '@prisma/client';
import type { Request } from 'express';
import { REQUIRE_STAFF_ROLE_KEY } from '../decorators/require-staff-role.decorator.js';
import type { AuthenticatedUser } from '../auth.types.js';

/** Runs after `JwtAuthGuard` — reads `@RequireStaffRole(...)` metadata and checks
 * `req.user.staffRole` against it. No metadata means no restriction. A non-staff
 * user (no `staffRole` in their token) never matches a role list. */
@Injectable()
export class StaffRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<StaffRole[] | undefined>(
      REQUIRE_STAFF_ROLE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest<Request & { user: AuthenticatedUser }>();
    return !!request.user.staffRole && requiredRoles.includes(request.user.staffRole);
  }
}
