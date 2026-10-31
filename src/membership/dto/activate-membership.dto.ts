import { CompanyPlan } from '@prisma/client';
import { IsEnum, IsISO8601, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Sales activating a membership offline. `PLATFORM_OPERATOR` only — this is
 * the one write that grants a company access to the paid product, so it
 * cannot be reachable by the company itself.
 */
export class ActivateMembershipDto {
  /** Defaults to whatever the company requested. Given explicitly when sales
   * sold them something other than what they clicked. */
  @IsOptional()
  @IsEnum(CompanyPlan)
  plan?: CompanyPlan;

  /** Omitted for an open-ended membership. */
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
