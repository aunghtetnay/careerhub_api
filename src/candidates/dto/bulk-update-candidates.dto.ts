import { PipelineStage, RejectionReason } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';

/**
 * Screening happens fifty applicants at a time, not one, and until now the
 * only way to move a batch was to move each row by hand.
 *
 * `ids` is capped: this writes a row per candidate plus a stage event per
 * move inside one transaction, and an unbounded batch would hold that
 * transaction open long enough to matter. 200 is comfortably more than a
 * full page of the grid, which is what anyone actually selects.
 */
export const BULK_MAX = 200;

export class BulkUpdateCandidatesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BULK_MAX)
  @IsString({ each: true })
  ids!: string[];

  @IsOptional()
  @IsEnum(PipelineStage)
  stage?: PipelineStage;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personRef)
  owner?: string;

  /** Same rule as the single update: only meaningful with a stage change. */
  @IsOptional()
  @IsEnum(RejectionReason)
  reason?: RejectionReason;

  @IsOptional()
  @IsString()
  @MaxLength(MAX.candidateNote)
  reasonNote?: string;
}
