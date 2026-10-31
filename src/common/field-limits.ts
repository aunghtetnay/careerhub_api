/**
 * Upper bounds for every free-text and numeric field that reaches the
 * database, in one place so a limit is never two different numbers in two
 * DTOs — a create and its matching update must agree, or an edit becomes a
 * way around the create's rule.
 *
 * These exist because there were none. A UAT tester posted a job whose title
 * was ~500 unbroken characters and the public board's card layout ran off the
 * page; the same input was reachable through the unauthenticated signup and
 * demo-request endpoints, which anyone on the internet can call. The UI is
 * hardened against long strings independently (see the web repo's job card) —
 * these stop the row being written at all.
 *
 * Numbers are deliberately generous: the point is to bound the absurd, not to
 * second-guess a real posting. Anything a person would plausibly type fits.
 */
export const MAX = {
  // --- People and accounts -------------------------------------------
  personName: 80,
  password: 128,
  phone: 40,
  headline: 160,
  workAuthorization: 80,

  // --- Organisations --------------------------------------------------
  companyName: 120,
  careersSlug: 60,
  headquarters: 120,
  /** Also the cap for any stored URL — a profile link, a company website. */
  url: 300,
  linkLabel: 60,

  // --- Jobs -------------------------------------------------------------
  jobTitle: 120,
  department: 60,
  location: 120,
  /** An interview address or a phone arrangement — longer than a job's
   * location, which is a city. */
  interviewLocation: 300,
  tag: 40,
  requirement: 200,
  screeningPrompt: 200,
  screeningOption: 100,
  /** A candidate's answer to one screening question. */
  screeningAnswer: 1000,

  // --- Hiring records ---------------------------------------------------
  /** `Candidate.role`, `Interview.role`, `Offer.role` — a job title by
   * convention, so it shares the job title's bound. */
  roleName: 120,
  /** A panel member, approver or owner: a person's name, by convention. */
  personRef: 80,
  equity: 60,

  // --- Storage ----------------------------------------------------------
  /** An R2 object key this API issued, or the original filename beside it. */
  storageKey: 300,
  fileName: 200,

  // --- Written feedback -------------------------------------------------
  /** An interviewer's written verdict, and a recruiter's note on a
   * candidate. Long enough for a real paragraph, short enough that the row
   * stays renderable in a drawer. */
  scorecardNotes: 2000,
  candidateNote: 2000,

  // --- Marketing / lead capture ----------------------------------------
  teamSize: 40,
  hiringFor: 300,
} as const;

/**
 * Numeric ceilings. `Prisma`'s `Int` is a 32-bit signed integer, so anything
 * above 2,147,483,647 fails at the database with an opaque error rather than
 * a clean 400 — every ceiling here sits well below that and is chosen for
 * plausibility, not for the column width.
 */
export const MAX_NUM = {
  /** One requisition with more than this many openings is a data-entry slip. */
  openings: 10_000,
  /** High enough for an annual figure in a low-denomination currency (MMK),
   * low enough to catch a mistyped one. */
  baseSalary: 2_000_000_000,
  /** A single interview, in minutes — eight hours. */
  durationMins: 480,
  /** Onboarding checklist sizes. */
  onboardingItems: 500,
} as const;
