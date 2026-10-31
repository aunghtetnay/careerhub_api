import { EmploymentType, JobStatus, SalaryCurrency, WorkMode } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
// Bounds live in one place so a create and its update can never drift apart.
import { MAX, MAX_NUM } from '../../common/field-limits.js';
import { JobQuestionDto, MAX_SCREENING_QUESTIONS } from './job-question.dto.js';

// Hand-written partial rather than pulling in `@nestjs/mapped-types` for one
// DTO — every field optional, same validators as `CreateJobDto` otherwise.
export class UpdateJobDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.jobTitle)
  title?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.department)
  department?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.location)
  location?: string;

  @IsOptional()
  @IsEnum(WorkMode)
  workMode?: WorkMode;

  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType;

  @IsOptional()
  @IsEnum(JobStatus)
  status?: JobStatus;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_NUM.openings)
  openings?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_NUM.baseSalary)
  salaryMin?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_NUM.baseSalary)
  salaryMax?: number;

  @IsOptional()
  @IsEnum(SalaryCurrency)
  salaryCurrency?: SalaryCurrency;

  // Applications close at the end of this day.
  @IsOptional()
  @IsISO8601()
  closingDate?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.tag, { each: true })
  @ArrayMaxSize(20)
  tags?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.requirement, { each: true })
  @ArrayMaxSize(20)
  requirements?: string[];

  // Present = replace the whole set (an empty array removes them all);
  // absent = leave the job's questions alone.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => JobQuestionDto)
  @ArrayMaxSize(MAX_SCREENING_QUESTIONS)
  questions?: JobQuestionDto[];
}
