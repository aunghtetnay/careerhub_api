import { IsEmail } from 'class-validator';
import { NormalizeEmail } from '../../common/normalize-email.js';

export class ForgotPasswordDto {
  @NormalizeEmail()
  @IsEmail()
  email!: string;
}
