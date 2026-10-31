import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';

export class CreateDemoRequestDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  name!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.companyName)
  company!: string;

  // Plain string, not validated against `TEAM_SIZES` — same "not solved
  // here" call `Job.location`/`Candidate.role` already made for similarly
  // free-form-ish fields; nothing server-side branches on this value.
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.teamSize)
  teamSize!: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX.hiringFor)
  hiringFor?: string;
}
