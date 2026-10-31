import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';
import { MAX_SCREENING_QUESTIONS } from '../../jobs/dto/job-question.dto.js';

export class ScreeningAnswerDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.storageKey)
  questionId!: string;

  // Always a string on the wire, whatever the question type — a number as
  // typed, "Yes"/"No", or the chosen option. `PortalService` checks it
  // against the question's own type.
  @IsString()
  @MaxLength(MAX.screeningAnswer)
  answer!: string;
}

/**
 * Every field optional, so a bare `POST` with no body (the pre-dialog
 * client) still applies with the profile CV and no answers — which is
 * exactly right for a job with no questions.
 */
export class ApplyJobDto {
  /** A CV uploaded just for this application via
   * `POST /portal/profile/resume-upload-url`. Absent = send the profile CV. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX.storageKey)
  resumeKey?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.fileName)
  resumeFileName?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScreeningAnswerDto)
  @ArrayMaxSize(MAX_SCREENING_QUESTIONS)
  answers?: ScreeningAnswerDto[];
}
