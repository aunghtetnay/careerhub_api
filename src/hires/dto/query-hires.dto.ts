import { OnboardingStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class QueryHiresDto {
  /** Only honored for a `PLATFORM_OPERATOR` session — a `STAFF` session is
   * always forced to its own `companyId`, this is ignored if present. */
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsEnum(OnboardingStatus)
  status?: OnboardingStatus;
}
