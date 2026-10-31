import { IsIn, IsInt, IsString, Max, Min, MinLength } from 'class-validator';

export const AVATAR_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

export class RequestAvatarUploadDto {
  @IsString()
  @MinLength(1)
  fileName!: string;

  // Images a browser can render in an <img> without surprises — no SVG,
  // which can carry script.
  @IsIn(AVATAR_CONTENT_TYPES)
  contentType!: (typeof AVATAR_CONTENT_TYPES)[number];

  /** Signed into the upload URL, so R2 enforces it, not just this check. */
  @IsInt()
  @Min(1)
  @Max(AVATAR_MAX_BYTES)
  contentLength!: number;
}
