import { IsString, MinLength } from 'class-validator';
import { IsStrongPassword } from '../../common/strong-password.js';

export class ResetPasswordDto {
  @IsString()
  @MinLength(1)
  token!: string;

  @IsStrongPassword()
  password!: string;
}
