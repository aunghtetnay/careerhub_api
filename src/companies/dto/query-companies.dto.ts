import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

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
