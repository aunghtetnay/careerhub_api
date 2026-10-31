import { CompanyPlan, CompanyStatus } from '@prisma/client';
import { IsEmail, IsEnum, IsOptional, IsString, IsUrl, Matches, MaxLength, MinLength } from 'class-validator';

// Every field optional — a `STAFF` admin only ever sends the profile fields
// (`web/…/settings/components/company-profile-form.tsx`), a `PLATFORM_OPERATOR`
// only ever sends `status` (`web/…/platform/company-detail-page.tsx`'s
// suspend/activate action). `CompaniesService.update` enforces who may set
// which fields — this DTO only validates shape.
export class UpdateCompanyDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  companyName?: string;

  @IsOptional()
  @Matches(/^[a-z0-9-]+$/, {
    message: 'careersSlug must be lowercase letters, numbers, and hyphens only',
  })
  @MinLength(2)
  careersSlug?: string;

  @IsOptional()
  @IsUrl()
  website?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  headquarters?: string;

  @IsOptional()
  @IsEmail()
  supportEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  about?: string;

  @IsOptional()
  @IsEnum(CompanyPlan)
  plan?: CompanyPlan;

  @IsOptional()
  @IsEnum(CompanyStatus)
  status?: CompanyStatus;
}
