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

export class CreateJobDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.jobTitle)
  title!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.department)
  department!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.location)
  location!: string;

  @IsEnum(WorkMode)
  workMode!: WorkMode;

  @IsEnum(EmploymentType)
  employmentType!: EmploymentType;

  @IsEnum(JobStatus)
  status!: JobStatus;

  @IsInt()
  @Min(1)
  @Max(MAX_NUM.openings)
  openings!: number;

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

  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.tag, { each: true })
  @ArrayMaxSize(20)
  tags!: string[];

  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.requirement, { each: true })
  @ArrayMaxSize(20)
  requirements!: string[];

  // Optional so an older client that never sends it still creates a job
  // with no questions.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => JobQuestionDto)
  @ArrayMaxSize(MAX_SCREENING_QUESTIONS)
  questions?: JobQuestionDto[];
}
