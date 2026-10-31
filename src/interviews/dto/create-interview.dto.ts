import { InterviewMode, InterviewType } from '@prisma/client';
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

export class CreateInterviewDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  candidateName!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.roleName)
  role!: string;

  @IsEnum(InterviewType)
  type!: InterviewType;

  @IsEnum(InterviewMode)
  mode!: InterviewMode;

  // Exactly one of `scheduledAt` or `proposedSlots` is required —
  // `InterviewsService.create` enforces that, since class-validator has no
  // clean "either/or" primitive and this DTO covers two real, distinct
  // request shapes (`NewInterviewPage`'s "Schedule now" vs "Propose times to
  // candidate" modes).
  @IsOptional()
  @IsISO8601()
  scheduledAt?: string;

  @IsInt()
  @Min(15)
  @Max(MAX_NUM.durationMins)
  durationMins!: number;

  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.personRef, { each: true })
  @ArrayMaxSize(20)
  @ArrayMinSize(1)
  panel!: string[];

  // Real `Candidate` link — optional so existing callers that only send the
  // free-text `candidateName`/`role` above keep working unchanged. Required
  // (enforced in the service) when `proposedSlots` is given, since there's
  // no one to notify otherwise.
  @IsOptional()
  @IsString()
  candidateId?: string;

  // Present only for the "propose times to candidate" mode — the candidate
  // later confirms one via `PATCH /portal/interviews/:id/schedule`.
  @IsOptional()
  @IsArray()
  @IsISO8601({}, { each: true })
  @ArrayMinSize(1)
  proposedSlots?: string[];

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
