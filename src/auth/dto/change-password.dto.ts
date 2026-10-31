import { IsString, MinLength } from 'class-validator';
import { IsStrongPassword } from '../../common/strong-password.js';

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  currentPassword!: string;

  // Same rules as registration and reset — a password changed to a weak one
  // is no better than a weak one chosen at signup.
  @IsStrongPassword()
  newPassword!: string;
}
