import { CandidateSource } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';

export class CreateCandidateDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personName)
  name!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.roleName)
  role!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.department)
  department!: string;

  @IsEnum(CandidateSource)
  source!: CandidateSource;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX.personRef)
  owner!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(MAX.tag, { each: true })
  @ArrayMaxSize(30)
  skills?: string[];
}
