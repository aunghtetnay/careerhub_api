import { IsIn, IsInt, IsString, Max, Min, MinLength } from 'class-validator';

/**
 * PDF and Word only. The upload goes straight to R2 without passing through
 * this API, so these two values are the entire check — there is no later
 * point at which the bytes can be inspected. Both are signed into the URL by
 * `StorageService.getUploadUrl`, which makes R2 itself reject a PUT whose
 * `Content-Type` or body size doesn't match what was requested here; a caller
 * cannot ask for a PDF and then push `cv.exe` through the same URL.
 *
 * Deliberately narrow: a résumé is read by a recruiter in a browser, so
 * anything that isn't a document a browser or Word can open is a liability,
 * not a convenience.
 */
export const RESUME_CONTENT_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

/** Matching extensions, checked against the file name so the stored object
 * can't be named `.exe` while declaring itself a PDF — the name is what a
 * recruiter's browser sees on download. */
export const RESUME_EXTENSIONS = ['pdf', 'doc', 'docx'] as const;

export const RESUME_MAX_BYTES = 5 * 1024 * 1024;

export class RequestResumeUploadDto {
  @IsString()
  @MinLength(1)
  fileName!: string;

  @IsIn(RESUME_CONTENT_TYPES, { message: 'Upload a PDF or Word document.' })
  contentType!: (typeof RESUME_CONTENT_TYPES)[number];

  /** Signed into the upload URL, so R2 enforces it, not just this check. */
  @IsInt()
  @Min(1)
  @Max(RESUME_MAX_BYTES, { message: 'Résumé must be 5 MB or smaller.' })
  contentLength!: number;
}
