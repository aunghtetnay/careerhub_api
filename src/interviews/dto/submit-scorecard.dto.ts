import { ScorecardRecommendation } from '@prisma/client';
import { IsEnum, IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { MAX } from '../../common/field-limits.js';

/** One interviewer's verdict. There is no separate "update" DTO: a second
 * submission by the same author edits their first, so the shape is identical
 * either way (`ScorecardsService.submit` upserts on
 * `[interviewId, authorId]`). */
export class SubmitScorecardDto {
  /** 1–5, matching the star control the candidate grid already uses. */
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsEnum(ScorecardRecommendation)
  recommendation!: ScorecardRecommendation;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX.scorecardNotes)
  notes!: string;
}
