import { ScreeningQuestionType } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';

/** Most postings need two or three; ten keeps the apply dialog one screen. */
export const MAX_SCREENING_QUESTIONS = 10;
export const MAX_SCREENING_OPTIONS = 10;

/** One screening question as a recruiter writes it — no id, since a job's
 * questions are replaced as a whole set on every save. Cross-field rules
 * (a `CHOICE` needs two options) live in `JobsService.normalizeQuestions`. */
export class JobQuestionDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.screeningPrompt)
  prompt!: string;

  @IsEnum(ScreeningQuestionType)
  type!: ScreeningQuestionType;

  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.screeningOption, { each: true })
  @ArrayMaxSize(MAX_SCREENING_OPTIONS)
  options!: string[];

  @IsBoolean()
  required!: boolean;
}
