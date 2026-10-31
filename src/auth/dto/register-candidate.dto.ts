import {
  IsEmail,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';
import { NormalizeEmail } from '../../common/normalize-email.js';
import { TrimText } from '../../common/trim-text.js';
import { IsStrongPassword } from '../../common/strong-password.js';

// Mirrors `web/src/features/auth/signup-page.tsx`'s form fields exactly
// (`confirmPassword` is a client-side-only check, not sent to the API).
export class RegisterCandidateDto {
  @TrimText()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  name!: string;

  @NormalizeEmail()
  @IsEmail()
  email!: string;

  @IsStrongPassword()
  password!: string;
}
