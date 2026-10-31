import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class QueryPipelineReportDto {
  /** Required for a `PLATFORM_OPERATOR`, ignored for `STAFF` — same rule as
   * every other company-scoped list in this app. */
  @IsOptional()
  @IsString()
  companyId?: string;

  /**
   * How far back to look, in days. Capped: this walks every stage event for
   * every candidate in the window, and "all time" on a busy account is a
   * report nobody reads and a query nobody budgeted for.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(730)
  days?: number;
}
