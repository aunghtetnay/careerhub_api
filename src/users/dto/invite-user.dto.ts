import { StaffRole } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';
import { NormalizeEmail } from '../../common/normalize-email.js';
import { TrimText } from '../../common/trim-text.js';

export class InviteUserDto {
  @TrimText()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  name!: string;

  @NormalizeEmail()
  @IsEmail()
  email!: string;

  @IsEnum(StaffRole)
  staffRole!: StaffRole;
}
