import { OfferStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  ValidateIf,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX, MAX_NUM } from '../../common/field-limits.js';

// Hand-written partial, same reasoning as `UpdateInterviewDto` — every field
// optional, same validators as `CreateOfferDto` otherwise, plus `status`/
// `approvalsReceived` which creation never accepts directly. No dedicated
// approve/withdraw endpoints — the FE's `useRequestApproval`/`useWithdrawOffer`
// send `{ status: ... }` through this same generic `PATCH`, the same
// "one PATCH covers every action" shape `useCloseJob`/`useCancelInterview`
// already use.
export class UpdateOfferDto {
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
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.department)
  department?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_NUM.baseSalary)
  baseSalary?: number;

  @IsOptional()
  @IsString()
  @MaxLength(MAX.equity)
  equity?: string;

  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.personRef, { each: true })
  @ArrayMaxSize(20)
  @ArrayMinSize(1)
  approvers?: string[];

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.personRef)
  owner?: string;

  @IsOptional()
  @IsEnum(OfferStatus)
  status?: OfferStatus;

  @IsOptional()
  @IsInt()
  @Min(0)
  approvalsReceived?: number;

  /** The deadline for the candidate to respond. Defaulted when the offer
   * is sent if left unset; `null` clears it. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601()
  expiresAt?: string | null;
}
