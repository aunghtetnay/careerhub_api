import { SetMetadata } from '@nestjs/common';
import type { UserType } from '@prisma/client';

export const REQUIRE_TYPE_KEY = 'requireType';

/** Restricts a controller/route to one or more `UserType`s — e.g. every `/platform/*`
 * controller should carry `@RequireType('PLATFORM_OPERATOR')`. */
export const RequireType = (...types: UserType[]) => SetMetadata(REQUIRE_TYPE_KEY, types);
