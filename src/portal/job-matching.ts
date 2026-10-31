import type { EmploymentType, WorkMode } from '@prisma/client';
import type { PublicJob } from '../jobs/public-job.js';
import type { RoleMatch } from './role-matcher.js';

export type JobPreferences = {
  preferredRoles: string[];
  preferredCategories: string[];
  preferredLocations: string[];
  preferredEmploymentTypes: EmploymentType[];
  preferredWorkModes: WorkMode[];
  /** The profile's "Position" — treated as one more target role. */
  position: string | null;
  /** Fallback only — used when no role or position is set, so a candidate
   * who filled in their profile but never set preferences still gets
   * something better than "newest". */
  headline: string | null;
};

/** `percent` is how much of what the candidate asked for this job meets
 * (0–100), which is what the UI shows as "92% match". */
export type ScoredJob = { job: PublicJob; percent: number; reasons: string[] };

// Weights are relative, not calibrated: a role match is the strongest single
// signal a candidate gives, a category next, then the logistics (where,
// what contract, what mode). Tuning these is a product call, not a bug fix.
const WEIGHTS = { role: 5, headline: 3, category: 3, location: 2, type: 1, mode: 1 } as const;

const MODE_LABELS: Record<WorkMode, string> = { REMOTE: 'Remote', HYBRID: 'Hybrid', ON_SITE: 'On-site' };
const TYPE_LABELS: Record<EmploymentType, string> = {
  FULL_TIME: 'Full-time',
  PART_TIME: 'Part-time',
  CONTRACT: 'Contract',
  INTERNSHIP: 'Internship',
};

export function hasPreferences(prefs: JobPreferences): boolean {
  return (
    prefs.preferredRoles.length +
      prefs.preferredCategories.length +
      prefs.preferredLocations.length +
      prefs.preferredEmploymentTypes.length +
      prefs.preferredWorkModes.length >
      0 || !!prefs.position?.trim()
  );
}

/** What the role matcher compares job titles against: preferred roles plus
 * the profile position, or — only when neither is set — the headline. */
export function targetRoles(prefs: JobPreferences): { roles: string[]; fromHeadline: boolean } {
  const seen = new Set<string>();
  const roles = [...prefs.preferredRoles, prefs.position ?? '']
    .map((role) => role.trim())
    .filter((role) => {
      const key = role.toLowerCase();
      if (!role || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  if (roles.length > 0) return { roles, fromHeadline: false };
  const headline = prefs.headline?.trim();
  return headline ? { roles: [headline], fromHeadline: true } : { roles: [], fromHeadline: false };
}

/**
 * Scores one job against a candidate's preferences, returning the
 * human-readable reasons alongside the number so the UI can say *why* a job
 * was recommended rather than presenting an opaque ranking.
 *
 * The percentage is earned ÷ possible, where "possible" only counts the
 * signals the candidate actually gave — someone who only set a role gets
 * 100% from a perfect role match, not 5/12. The role signal is graded by
 * `roleMatch.relevance` (from `RoleMatcher`, AI or local), everything else
 * is a plain yes/no.
 */
export function scoreJob(
  job: PublicJob,
  prefs: JobPreferences,
  roleMatch: RoleMatch | undefined,
): ScoredJob {
  const reasons: string[] = [];
  let earned = 0;
  let possible = 0;

  const { roles, fromHeadline } = targetRoles(prefs);
  if (roles.length > 0) {
    const weight = fromHeadline ? WEIGHTS.headline : WEIGHTS.role;
    possible += weight;
    if (roleMatch) {
      earned += (weight * roleMatch.relevance) / 100;
      reasons.push(
        fromHeadline
          ? 'Matches your headline'
          : roleMatch.relevance >= 90
            ? `Role: ${roleMatch.matchedRole}`
            : `Similar to ${roleMatch.matchedRole}`,
      );
    }
  }

  if (prefs.preferredCategories.length > 0) {
    possible += WEIGHTS.category;
    if (prefs.preferredCategories.includes(job.department)) {
      earned += WEIGHTS.category;
      reasons.push(job.department);
    }
  }

  const location = job.location.toLowerCase();
  const place = prefs.preferredLocations.find((wanted) => {
    // "Yangon, Myanmar" should match a job posted as just "Yangon", and a
    // preferred "Remote" should match any REMOTE job however it's worded.
    const city = wanted.split(',')[0].trim().toLowerCase();
    if (city === 'remote') return job.workMode === 'REMOTE' || location.includes('remote');
    return city !== '' && location.includes(city);
  });
  if (prefs.preferredLocations.length > 0) {
    possible += WEIGHTS.location;
    if (place) {
      earned += WEIGHTS.location;
      reasons.push(place.split(',')[0].trim());
    }
  }

  if (prefs.preferredEmploymentTypes.length > 0) {
    possible += WEIGHTS.type;
    if (prefs.preferredEmploymentTypes.includes(job.employmentType)) {
      earned += WEIGHTS.type;
      reasons.push(TYPE_LABELS[job.employmentType]);
    }
  }

  if (prefs.preferredWorkModes.length > 0) {
    possible += WEIGHTS.mode;
    if (prefs.preferredWorkModes.includes(job.workMode)) {
      earned += WEIGHTS.mode;
      // A "Remote" location reason already says it — don't say it twice.
      if (!(job.workMode === 'REMOTE' && place?.toLowerCase().startsWith('remote'))) {
        reasons.push(MODE_LABELS[job.workMode]);
      }
    }
  }

  const percent = possible === 0 ? 0 : Math.round((earned / possible) * 100);
  return { job, percent, reasons };
}
