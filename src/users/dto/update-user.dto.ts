import { AccountStatus, StaffRole } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

// Hand-written partial, same reasoning as every other module's update DTO —
// `staffRole` covers the Team section's role `Select`, `status` covers
// "Deactivate" (and, in principle, reactivating). One generic `PATCH` for
// both actions, the same "one PATCH covers every action" shape every other
// resource module's one-field actions already use.
export class UpdateUserDto {
  @IsOptional()
  @IsEnum(StaffRole)
  staffRole?: StaffRole;

  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;
}
