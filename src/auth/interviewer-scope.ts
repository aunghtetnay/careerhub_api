import type { AuthenticatedUser } from './auth.types.js';

/**
 * An `INTERVIEWER` could read every candidate in the company — every
 * application, note and scorecard, for roles they had nothing to do with.
 * Read-only, but the whole company's hiring file is not "read-only data".
 *
 * They are now scoped to the people they are actually on a panel for.
 * Everyone else (`ADMIN`, `RECRUITER`, `HIRING_MANAGER`, and a
 * `PLATFORM_OPERATOR` looking at one company) sees the company's full set,
 * which is what their jobs require.
 *
 * Scoped by `Interview.panelUserIds` rather than by the panel's display
 * names: this decides who can read a candidate's file, and a free-text name
 * breaks on a rename or a namesake.
 */
export function isScopedInterviewer(user: AuthenticatedUser): boolean {
  return user.type === 'STAFF' && user.staffRole === 'INTERVIEWER';
}

/**
 * A `Candidate` where-clause fragment. Spread into an existing `where`; it
 * contributes nothing for a role that sees everything.
 *
 * An interviewer with no panels matches nothing, which is correct: they
 * have not been asked to assess anyone yet.
 */
export function interviewerCandidateScope(user: AuthenticatedUser) {
  if (!isScopedInterviewer(user)) return {};
  return { interviews: { some: { panelUserIds: { has: user.sub } } } };
}

/** The same rule for reading `Interview` rows directly. */
export function interviewerInterviewScope(user: AuthenticatedUser) {
  if (!isScopedInterviewer(user)) return {};
  return { panelUserIds: { has: user.sub } };
}
