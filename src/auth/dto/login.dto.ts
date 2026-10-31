import { IsEmail, IsString, MinLength } from 'class-validator';
import { NormalizeEmail } from '../../common/normalize-email.js';

export class LoginDto {
  @NormalizeEmail()
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;
}
