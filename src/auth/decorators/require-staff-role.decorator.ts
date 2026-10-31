import { SetMetadata } from '@nestjs/common';
import type { StaffRole } from '@prisma/client';

export const REQUIRE_STAFF_ROLE_KEY = 'requireStaffRole';

/** Restricts a route to specific `StaffRole`s within `type = STAFF` — e.g. company
 * profile/billing edits should carry `@RequireStaffRole('ADMIN')`. */
export const RequireStaffRole = (...roles: StaffRole[]) =>
  SetMetadata(REQUIRE_STAFF_ROLE_KEY, roles);
