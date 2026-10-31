import { CandidateSource, PipelineStage, RejectionReason } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';

// Hand-written partial, same reasoning as `UpdateJobDto` — every field
// optional, same validators as `CreateCandidateDto` otherwise, plus `stage`/
// `rating` which creation never accepts directly.
export class UpdateCandidateDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.roleName)
  role?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.department)
  department?: string;

  @IsOptional()
  @IsEnum(PipelineStage)
  stage?: PipelineStage;

  @IsOptional()
  @IsEnum(CandidateSource)
  source?: CandidateSource;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personRef)
  owner?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.tag, { each: true })
  @ArrayMaxSize(30)
  skills?: string[];

  /**
   * Why the candidate was moved. Recorded on the `CandidateStageEvent` this
   * update writes, not on the candidate — the answer belongs to the move,
   * and a candidate rejected for one role and hired for another has two
   * different ones.
   *
   * Only meaningful alongside a `stage` change; `CandidatesService.update`
   * rejects it otherwise rather than silently dropping it.
   */
  @IsOptional()
  @IsEnum(RejectionReason)
  reason?: RejectionReason;

  @IsOptional()
  @IsString()
  @MaxLength(MAX.candidateNote)
  reasonNote?: string;
}
