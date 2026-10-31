import { PipelineStage } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class QueryCandidatesDto {
  /** Only honored for a `PLATFORM_OPERATOR` session — a `STAFF` session is
   * always forced to its own `companyId`, this is ignored if present. */
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsEnum(PipelineStage)
  stage?: PipelineStage;

  /** Scopes the list to one requisition's own applicants. The company-wide
   * board is unusable past a handful of open roles — a real pipeline belongs
   * to a job, and this is what `/admin/jobs/:jobId/pipeline` reads. */
  @IsOptional()
  @IsString()
  jobId?: string;
}
