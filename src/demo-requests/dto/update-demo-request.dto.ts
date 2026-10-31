import { DemoRequestStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

// The only ever-patched field — status. Kept a DTO (rather than a bare
// `{ status }` param) for symmetry with every other module's `Update*Dto`.
export class UpdateDemoRequestDto {
  @IsOptional()
  @IsEnum(DemoRequestStatus)
  status?: DemoRequestStatus;
}
