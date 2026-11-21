import { IsOptional, IsString } from 'class-validator';
import { PeriodQueryDto } from './period.dto.js';

export class QuerySummaryDto extends PeriodQueryDto {
  /**
   * For `STAFF` this is ignored — they only ever get their own company.
   *
   * For a `PLATFORM_OPERATOR` it is genuinely optional, and that is the
   * difference from every other company-scoped query in this app: omitting
   * it asks for the whole estate rather than being an error. "How is Career
   * Hub doing" is a real question with no company in it, and the operator
   * is the only person who can ask it.
   */
  @IsOptional()
  @IsString()
  companyId?: string;
}
