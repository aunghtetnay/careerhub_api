import { CompanyPlan, CompanyStatus, MembershipStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** Same ceiling the public job board uses — one page should be a page, not
 * an export. */
export const MAX_COMPANY_PAGE_SIZE = 100;
export const DEFAULT_COMPANY_PAGE_SIZE = 25;

/**
 * Platform Admin's company list. It returned every company unbounded, which
 * was fine at nine and is a problem at nine hundred — the operator's own
 * screen is the first thing to fall over, and it is the screen they need
 * most when there are a lot of tenants.
 */
export class QueryCompaniesDto {
  /** Matches the company name or its careers slug, case-insensitively. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  /** Platform approval. */
  @IsOptional()
  @IsEnum(CompanyStatus)
  status?: CompanyStatus;

  @IsOptional()
  @IsEnum(CompanyPlan)
  plan?: CompanyPlan;

  /**
   * Filtered on the **derived** status, not the stored column — a
   * membership whose expiry has passed is over whether or not anything has
   * written that down, and this list already renders it as `EXPIRED`. A
   * filter that disagreed with the badge beside it would be worse than no
   * filter. See `membershipWhere` in the service.
   */
  @IsOptional()
  @IsEnum(MembershipStatus)
  membershipStatus?: MembershipStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_COMPANY_PAGE_SIZE)
  pageSize?: number;
}
