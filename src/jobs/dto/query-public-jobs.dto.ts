import { EmploymentType, WorkMode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const POSTED_WITHIN = ['1d', '7d', '30d'] as const;
export type PostedWithin = (typeof POSTED_WITHIN)[number];

export const PUBLIC_JOB_SORTS = ['newest', 'oldest'] as const;
export type PublicJobSort = (typeof PUBLIC_JOB_SORTS)[number];

export const MAX_PAGE_SIZE = 50;

/** A repeated query param (`?types=A&types=B`) arrives as an array, a single
 * one as a bare string — normalise both to an array. Deliberately no comma
 * splitting: `department` is free text and could contain one. */
const toArray = ({ value }: { value: unknown }) =>
  value === undefined ? undefined : (Array.isArray(value) ? value : [value]).map(String);

export class QueryPublicJobsDto {
  /** Matched against title, company name, and department. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  /** Substring of `Job.location`; `remote` also matches any `REMOTE` job. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  location?: string;

  @IsOptional()
  @Transform(toArray)
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  categories?: string[];

  @IsOptional()
  @Transform(toArray)
  @IsArray()
  @IsEnum(EmploymentType, { each: true })
  types?: EmploymentType[];

  @IsOptional()
  @Transform(toArray)
  @IsArray()
  @IsEnum(WorkMode, { each: true })
  modes?: WorkMode[];

  @IsOptional()
  @IsIn(POSTED_WITHIN)
  postedWithin?: PostedWithin;

  @IsOptional()
  @IsIn(PUBLIC_JOB_SORTS)
  sort?: PublicJobSort;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  pageSize?: number;
}
