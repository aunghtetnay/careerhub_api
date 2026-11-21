import { IsOptional, IsString } from 'class-validator';
import { PeriodQueryDto } from './period.dto.js';

export class QueryPipelineReportDto extends PeriodQueryDto {
  /** Required for a `PLATFORM_OPERATOR`, ignored for `STAFF` — same rule as
   * every other company-scoped list in this app. */
  @IsOptional()
  @IsString()
  companyId?: string;
}
