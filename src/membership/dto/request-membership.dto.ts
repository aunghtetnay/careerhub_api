import { CompanyPlan } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class RequestMembershipDto {
  /** Validated against the enum here and against the published catalogue in
   * the service — a plan can be withdrawn from sale without a migration. */
  @IsEnum(CompanyPlan)
  plan!: CompanyPlan;
}
