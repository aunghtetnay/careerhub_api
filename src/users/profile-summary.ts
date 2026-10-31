import type { SalaryCurrency } from '@prisma/client';
import type { StorageService } from '../storage/storage.service.js';

export type ProfileLink = { label: string; url: string };

export type ProfileSummary = {
  phone: string | null;
  location: string | null;
  headline: string | null;
  workAuthorization: string | null;
  position: string | null;
  /** Monthly, whole units of `expectedSalaryCurrency`. Null = not stated. */
  expectedSalary: number | null;
  expectedSalaryCurrency: SalaryCurrency;
  skills: string[];
  links: ProfileLink[];
  resumeFileName: string | null;
  /** A presigned R2 URL, resolved fresh on every call — never cache this
   * beyond the request, it expires. */
  resumeUrl: string | null;
  /** Presigned R2 URL for the profile photo — same expiry caveat. */
  avatarUrl: string | null;
};

type ProfileFields = {
  phone: string | null;
  location: string | null;
  headline: string | null;
  workAuthorization: string | null;
  position: string | null;
  expectedSalary: number | null;
  expectedSalaryCurrency: SalaryCurrency;
  skills: string[];
  links: unknown;
  resumeKey: string | null;
  resumeFileName: string | null;
  avatarKey: string | null;
};

/** Shared by `PortalService.getProfile` (a candidate reading their own
 * profile) and `CandidatesService.getProfile` (a recruiter reading a
 * self-applied candidate's profile) — same narrow projection, same
 * presigned-URL resolution, so the two can't drift apart. Never selects
 * `passwordHash`/`tokenVersion`/token hashes; callers must select only the
 * `ProfileFields` above off `User`. */
export async function toProfileSummary(
  user: ProfileFields,
  storage: StorageService,
): Promise<ProfileSummary> {
  return {
    phone: user.phone,
    location: user.location,
    headline: user.headline,
    workAuthorization: user.workAuthorization,
    position: user.position,
    expectedSalary: user.expectedSalary,
    expectedSalaryCurrency: user.expectedSalaryCurrency,
    skills: user.skills,
    links: (user.links as ProfileLink[] | null) ?? [],
    resumeFileName: user.resumeFileName,
    resumeUrl: user.resumeKey ? await storage.getDownloadUrl(user.resumeKey) : null,
    avatarUrl: user.avatarKey ? await storage.getDownloadUrl(user.avatarKey) : null,
  };
}
