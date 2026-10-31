import { JobStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';

export class QueryJobsDto {
  /** Only honored for a `PLATFORM_OPERATOR` session — a `STAFF` session is
   * always forced to its own `companyId`, this is ignored if present. */
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsEnum(JobStatus)
  status?: JobStatus;

  /** `true` returns the archive instead of the live list — not a filter on
   * top of it. A query string carries no booleans, so `'true'` is coerced
   * here rather than leaving every truthy string to mean true. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  archived?: boolean;
}
