import { InterviewMode, InterviewStatus, InterviewType } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX, MAX_NUM } from '../../common/field-limits.js';

// Hand-written partial, same reasoning as `UpdateJobDto`/`UpdateCandidateDto`
// — every field optional, same validators as `CreateInterviewDto` otherwise,
// plus `status`/`scorecardsSubmitted` which creation never accepts directly.
// No server-side "reset on reschedule" logic here on purpose — the FE's
// `useRescheduleInterview` sends the full desired end state
// (`scheduledAt`/`durationMins`/`status: 'Scheduled'`/`scorecardsSubmitted: 0`)
// in one `PATCH`, the same generic-update-covers-every-action shape
// `useCloseJob`/`useAdvanceStage` already use.
export class UpdateInterviewDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  candidateName?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.roleName)
  role?: string;

  @IsOptional()
  @IsEnum(InterviewType)
  type?: InterviewType;

  @IsOptional()
  @IsEnum(InterviewStatus)
  status?: InterviewStatus;

  @IsOptional()
  @IsEnum(InterviewMode)
  mode?: InterviewMode;

  @IsOptional()
  @IsISO8601()
  scheduledAt?: string;

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(MAX_NUM.durationMins)
  durationMins?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.personRef, { each: true })
  @ArrayMaxSize(20)
  @ArrayMinSize(1)
  panel?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  scorecardsSubmitted?: number;

  @IsOptional()
  @IsString()
  candidateId?: string;

  /**
   * How the candidate joins. Which of these is required depends on `mode`
   * and is enforced in `InterviewsService` — a DTO cannot see across fields
   * cleanly, and the rule reads better next to the thing it protects.
   */
  @IsOptional()
  @IsUrl({ require_protocol: true }, { message: 'meetingLink must be a full URL, including https://' })
  @MaxLength(MAX.url)
  meetingLink?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.interviewLocation)
  location?: string;
}
