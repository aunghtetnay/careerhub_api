import { IsOptional, IsString } from 'class-validator';

export class QueryUsersDto {
  /** Only honored for a `PLATFORM_OPERATOR` session — a `STAFF` session is
   * always forced to its own `companyId`, this is ignored if present. */
  @IsOptional()
  @IsString()
  companyId?: string;
}
