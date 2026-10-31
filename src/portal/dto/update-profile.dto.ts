import { SalaryCurrency } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { LinkDto } from './link.dto.js';
import { MAX, MAX_NUM } from '../../common/field-limits.js';

// Hand-written partial, same reasoning as every other module's `Update*Dto`
// — every field optional, one generic `PATCH` covering both a profile-field
// edit and finalizing a résumé upload (`resumeKey`/`resumeFileName`, set
// only after a direct-to-R2 PUT succeeds — see `PortalService.updateProfile`).
export class UpdateProfileDto {
  // Digits and the usual separators only. The form enforced this too, but a
  // rule that lives only in the browser is a suggestion, not validation —
  // `PATCH /portal/profile {"phone":"abcdefg"}` was accepted and stored.
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.phone)
  @Matches(/^[0-9+\-()\s]+$/, {
    message: 'phone may contain only digits and + - ( ) and spaces',
  })
  @Matches(/(?:\D*\d){7}/, { message: 'phone must contain at least 7 digits' })
  phone?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.location)
  location?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.headline)
  headline?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.workAuthorization)
  workAuthorization?: string;

  // `null` clears it — `@IsOptional` lets `null` through, and Prisma writes
  // it as-is, same as `avatarKey` below.
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.jobTitle)
  position?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_NUM.baseSalary)
  expectedSalary?: number | null;

  @IsOptional()
  @IsEnum(SalaryCurrency)
  expectedSalaryCurrency?: SalaryCurrency;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.tag, { each: true })
  @ArrayMaxSize(30)
  skills?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => LinkDto)
  links?: LinkDto[];

  @IsOptional()
  @IsString()
  @MaxLength(MAX.storageKey)
  resumeKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX.fileName)
  resumeFileName?: string;

  /** Set after a direct-to-R2 photo upload succeeds; `null` removes the
   * photo. Must be a key this API issued to the caller — see
   * `PortalService.updateProfile`. */
  @IsOptional()
  @IsString()
  avatarKey?: string | null;
}
