import { EmploymentType, WorkMode } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

// Every list is replaced wholesale when present (the form always sends the
// full list), and an empty array clears it — "no preference".
export class UpdatePreferencesDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  preferredRoles?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  preferredCategories?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  preferredLocations?: string[];

  @IsOptional()
  @IsArray()
  @IsEnum(EmploymentType, { each: true })
  preferredEmploymentTypes?: EmploymentType[];

  @IsOptional()
  @IsArray()
  @IsEnum(WorkMode, { each: true })
  preferredWorkModes?: WorkMode[];
}
