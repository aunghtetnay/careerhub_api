import { HrisSync, OnboardingStatus } from '@prisma/client';
import {
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';

// Hand-written partial, same reasoning as `UpdateOfferDto` — every field
// optional, same validators as `CreateHireDto` otherwise, plus `status`/
// `tasksCompleted`/`documentsReceived`/`hrisSync` which creation never
// accepts directly. No dedicated retry-sync/cancel endpoints — the FE's
// `useRetryHrisSync`/`useCancelOnboarding` send `{ ... }` through this same
// generic `PATCH`, the same "one PATCH covers every action" shape every
// other resource module's one-field actions already use.
export class UpdateHireDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.roleName)
  role?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.department)
  department?: string;

  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.personRef)
  owner?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  tasksTotal?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  documentsRequired?: number;

  @IsOptional()
  @IsEnum(OnboardingStatus)
  status?: OnboardingStatus;

  @IsOptional()
  @IsInt()
  @Min(0)
  tasksCompleted?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  documentsReceived?: number;

  @IsOptional()
  @IsEnum(HrisSync)
  hrisSync?: HrisSync;
}
