import {
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX, MAX_NUM } from '../../common/field-limits.js';

export class CreateHireDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  name!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.roleName)
  role!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX.department)
  department!: string;

  @IsISO8601()
  startDate!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX.personRef)
  owner!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_NUM.onboardingItems)
  tasksTotal!: number;

  @IsInt()
  @Min(1)
  @Max(MAX_NUM.onboardingItems)
  documentsRequired!: number;

  // Real `Offer` link — optional for the same reason
  // `CreateInterviewDto.candidateId` is: existing callers that only send the
  // free-text fields above keep working unchanged. `HiresService.create`
  // requires the offer to be `ACCEPTED` and derives `candidateId` from it.
  @IsOptional()
  @IsString()
  offerId?: string;

  /**
   * Start onboarding straight from the pipeline, for a candidate marked
   * `Hired`. `Hire.candidateId` has always existed; only `offerId` was ever
   * exposed, so the one route into onboarding ran through an accepted
   * offer — and a candidate hired without one (a direct hire, a verbal
   * offer recorded after the fact) had no way in at all. Which is why the
   * live data had two candidates at `Hired` and zero onboarding records.
   */
  @IsOptional()
  @IsString()
  candidateId?: string;
}
