import { IsString, MaxLength, MinLength } from 'class-validator';
import { MAX } from '../../common/field-limits.js';

export class CreateNoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.candidateNote)
  body!: string;
}
