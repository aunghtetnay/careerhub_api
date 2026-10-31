import { CompanyPlan } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';
import { NormalizeEmail } from '../../common/normalize-email.js';
import { TrimText } from '../../common/trim-text.js';
import { IsStrongPassword } from '../../common/strong-password.js';

// Mirrors `web/src/features/auth/employer-signup-page.tsx`'s form fields
// exactly — company profile fields plus the first admin's own account
// (`confirmPassword` is a client-side-only check, not sent to the API).
export class RegisterEmployerDto {
  @TrimText()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.companyName)
  companyName!: string;

  @Matches(/^[a-z0-9-]+$/, {
    message: 'careersSlug must be lowercase letters, numbers, and hyphens only',
  })
  @MinLength(2)
  @MaxLength(MAX.careersSlug)
  careersSlug!: string;

  @IsUrl()
  @MaxLength(MAX.url)
  website!: string;

  @TrimText()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.headquarters)
  headquarters!: string;

  @NormalizeEmail()
  @IsEmail()
  supportEmail!: string;

  @IsEnum(CompanyPlan)
  plan!: CompanyPlan;

  @TrimText()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  adminName!: string;

  @NormalizeEmail()
  @IsEmail()
  adminEmail!: string;

  @IsStrongPassword()
  password!: string;
}
