import {
  ArrayMaxSize,
  IsArray,
  IsIn,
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

export class CreateOfferDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  candidateName!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.roleName)
  role!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX.department)
  department!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_NUM.baseSalary)
  baseSalary!: number;

  /** Omitted on purpose by most callers: the offer inherits the currency of
   * the job the candidate applied to, which is the only place it was ever
   * stated. Sent explicitly only when there is no job to inherit from. */
  @IsOptional()
  @IsIn(['MMK', 'USD', 'SGD', 'THB'])
  currency?: string;

  @IsString()
  @MaxLength(MAX.equity)
  equity!: string;

  @IsISO8601()
  startDate!: string;

  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.personRef, { each: true })
  @ArrayMaxSize(20)
  /** May be empty. Routing an offer for sign-off is a process some teams
   * run and others do not, and requiring one approver made every team
   * invent a name — which is worse than recording that nobody approved
   * it. It also made sending an offer straight from the pipeline
   * impossible without fabricating data. */
  approvers!: string[];

  @IsString()
  @MinLength(1)
  @MaxLength(MAX.personRef)
  owner!: string;

  // Optional real link to a `Candidate` — lets `GET /portal/offers` and
  // `PATCH /portal/offers/:id/respond` find "my" offers by relation instead
  // of a name match. Existing callers that don't send it keep working
  // unchanged.
  @IsOptional()
  @IsString()
  candidateId?: string;

  /** The deadline for the candidate to respond. Defaulted when the offer
   * is sent if left unset; `null` clears it. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601()
  expiresAt?: string | null;
}
