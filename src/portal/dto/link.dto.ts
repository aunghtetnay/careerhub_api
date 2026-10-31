import {
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MAX } from '../../common/field-limits.js';

export class LinkDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.linkLabel)
  label!: string;

  @IsUrl()
  @MaxLength(MAX.url)
  url!: string;
}
