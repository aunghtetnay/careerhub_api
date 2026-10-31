import type {
  EmploymentType,
  SalaryCurrency,
  ScreeningQuestionType,
  WorkMode,
} from '@prisma/client';

/** A screening question as the applicant sees it — no `order`/`createdAt`,
 * the array is already in display order. */
export type PublicJobQuestion = {
  id: string;
  prompt: string;
  type: ScreeningQuestionType;
  options: string[];
  required: boolean;
};

/** The public job board's wire shape — deliberately narrower than `Job`.
 * `candidates`/`candidateNames`/`postedById` are internal-only and must
 * never appear here. Shared by `JobsService`'s public reads and
 * `PortalService`'s recommendations, so the two can't drift apart. */
export type PublicJob = {
  id: string;
  companyId: string;
  companyName: string;
  title: string;
  department: string;
  location: string;
  workMode: WorkMode;
  employmentType: EmploymentType;
  postedAt: Date;
  tags: string[];
  requirements: string[];
  openings: number;
  // Advertised range — either bound may be null, meaning the posting quotes
  // only a floor, only a ceiling, or nothing at all.
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: SalaryCurrency;
  // Null = no advertised deadline.
  closingDate: Date | null;
  // What the apply dialog asks. Empty = apply with just a CV.
  questions: PublicJobQuestion[];
};

/** A narrow `select`, not `include` — see the `PublicJob` note above. */
export const publicJobSelect = {
  id: true,
  companyId: true,
  title: true,
  department: true,
  location: true,
  workMode: true,
  employmentType: true,
  postedAt: true,
  tags: true,
  requirements: true,
  openings: true,
  salaryMin: true,
  salaryMax: true,
  salaryCurrency: true,
  closingDate: true,
  questions: {
    select: { id: true, prompt: true, type: true, options: true, required: true },
    orderBy: { order: 'asc' },
  },
  company: { select: { companyName: true } },
} as const;

type PublicJobRow = Omit<PublicJob, 'companyName'> & { company: { companyName: string } };

export function toPublicJob(job: PublicJobRow): PublicJob {
  const { company, ...rest } = job;
  return { ...rest, companyName: company.companyName };
}
