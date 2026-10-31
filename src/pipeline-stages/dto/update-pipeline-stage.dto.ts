import { IsInt, IsOptional, IsString, Min, MinLength, MaxLength } from 'class-validator';

// Both fields optional — `stages-section.tsx`'s rename commits `label` alone,
// its reorder commits `order` alone. Neither `stage` nor `companyId` is
// settable here: the 6 rows per company are fixed at creation, only their
// display label/position ever change.
export class UpdatePipelineStageDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(32)
  label?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;
}
