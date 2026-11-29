import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient({
  adapter: new PrismaPg(process.env.DATABASE_URL!),
});

// The 6 fixed `PipelineStage` enum values, in their canonical display order —
// every company's `PipelineStageConfig` rows start out matching this exactly
// (a company can then rename/reorder its own copy). Also seeded, identically,
// by `AuthService.registerEmployer` for a real self-registered employer.
const CANONICAL_PIPELINE_STAGES = [
  { stage: 'Applied' as const, label: 'Applied', order: 0 },
  { stage: 'Screening' as const, label: 'Screening', order: 1 },
  { stage: 'Interview' as const, label: 'Interview', order: 2 },
  { stage: 'Offer' as const, label: 'Offer', order: 3 },
  { stage: 'Hired' as const, label: 'Hired', order: 4 },
  { stage: 'Rejected' as const, label: 'Rejected', order: 5 },
];

// Matches `web/src/features/admin/settings/data/companies.ts` 1:1 so the
// seeded data lines up with what the FE mock already shows.
const COMPANIES = [
  {
    id: 'CO-1',
    companyName: 'Career Hub',
    careersSlug: 'career-hub',
    website: 'https://careerhub.io',
    headquarters: 'Yangon, Myanmar',
    supportEmail: 'talent@careerhub.io',
    about:
      'We build the hiring software our own recruiters wanted — fast pipelines, honest feedback, and no black holes for candidates.',
    plan: 'Starter' as const,
  },
  {
    id: 'CO-2',
    companyName: 'Nova Robotics',
    careersSlug: 'nova-robotics',
    website: 'https://novarobotics.example',
    headquarters: 'Singapore',
    supportEmail: 'people@novarobotics.example',
    about: 'Warehouse automation hardware and the software that runs it. Small team, hiring fast.',
    plan: 'Growth' as const,
  },
];

// Matches `web/src/features/admin/settings/data/workspace.ts`'s `teamMembers`
// — assigned to CO-1, the same company the original singleton mock described.
const STAFF = [
  { name: 'Ei Phyu', email: 'ei.phyu@careerhub.io', role: 'ADMIN' as const },
  { name: 'Moe Moe', email: 'moe.moe@careerhub.io', role: 'RECRUITER' as const },
  { name: 'Thura Zaw', email: 'thura.zaw@careerhub.io', role: 'RECRUITER' as const },
  { name: 'Nay Lin', email: 'nay.lin@careerhub.io', role: 'HIRING_MANAGER' as const },
  { name: 'Khin Sandar', email: 'khin.sandar@careerhub.io', role: 'HIRING_MANAGER' as const },
  { name: 'Yu Yu Khaing', email: 'yu.yu@careerhub.io', role: 'INTERVIEWER' as const },
];

// Matches `web/src/features/admin/jobs/data/jobs.ts` 1:1 (minus the mock's
// own `JOB-####` ids — those were only ever a label, not a real key; real
// rows get a normal cuid) so `/admin/jobs` shows the same demo data after
// this pass as before it. Wire enum values (`ON_SITE`, `FULL_TIME`, …) per
// `schema.prisma`'s `WorkMode`/`EmploymentType` comment — the FE translates
// these back at `features/admin/jobs/api.ts`.
const JOBS = [
  { companyId: 'CO-1', title: 'Senior Frontend Engineer', department: 'Engineering', location: 'Yangon, MM', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Open', openings: 2, candidates: 48, candidateNames: ['Aung Ko', 'May Thu', 'Nilar Win'], postedAt: '2026-08-14', tags: ['React', 'TypeScript', 'Senior'], requirements: ['5+ years building production React applications', 'Strong TypeScript fluency', 'Experience with component-driven design systems'] },
  { companyId: 'CO-1', title: 'Product Designer', department: 'Design', location: 'Remote — APAC', workMode: 'REMOTE', employmentType: 'FULL_TIME', status: 'Open', openings: 1, candidates: 31, candidateNames: ['Su Su', 'Kyaw Lin'], postedAt: '2026-08-22', tags: ['Figma', 'Design systems'], requirements: ['3+ years of product design experience', 'Advanced Figma proficiency', 'A portfolio showing shipped design-system work'] },
  { companyId: 'CO-1', title: 'Backend Engineer, Payments', department: 'Engineering', location: 'Singapore', workMode: 'ON_SITE', employmentType: 'FULL_TIME', status: 'Open', openings: 3, candidates: 64, candidateNames: ['Zaw Min', 'Hnin Wai', 'Tun Tun', 'Aye Chan'], postedAt: '2026-07-30', tags: ['Go', 'Payments', 'Distributed'], requirements: ['5+ years of backend engineering in Go or a similar language', 'Experience with payment or ledger systems', 'Comfortable owning a distributed service in production'] },
  { companyId: 'CO-1', title: 'Data Analyst', department: 'Data', location: 'Yangon, MM', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Paused', openings: 1, candidates: 22, candidateNames: ['Myo Set', 'Khin Khin'], postedAt: '2026-06-18', tags: ['SQL', 'dbt'], requirements: ['2+ years writing production SQL', 'Experience with dbt or a similar transformation tool', "Bachelor's degree in a quantitative field"] },
  { companyId: 'CO-1', title: 'Talent Acquisition Partner', department: 'People', location: 'Bangkok, TH', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Open', openings: 1, candidates: 17, candidateNames: ['Phyo Wai'], postedAt: '2026-09-01', tags: ['Recruiting', 'ATS'], requirements: ['3+ years of full-cycle recruiting', 'Hands-on ATS experience', 'Strong stakeholder communication'] },
  { companyId: 'CO-2', title: 'Mobile Engineer (iOS)', department: 'Engineering', location: 'Remote — Global', workMode: 'REMOTE', employmentType: 'CONTRACT', status: 'Open', openings: 2, candidates: 39, candidateNames: ['Kaung Myat', 'Thiri Aung', 'Sai Han'], postedAt: '2026-08-05', tags: ['Swift', 'Mobile'], requirements: ['4+ years of native iOS development in Swift', 'Experience shipping apps on the App Store', 'Comfortable working across time zones as a contractor'] },
  { companyId: 'CO-1', title: 'Customer Success Manager', department: 'Customer', location: 'Kuala Lumpur, MY', workMode: 'ON_SITE', employmentType: 'FULL_TIME', status: 'Closed', openings: 1, candidates: 55, candidateNames: ['Wai Yan', 'Nandar Oo'], postedAt: '2026-05-11', tags: ['SaaS', 'Enterprise'], requirements: ['3+ years in a customer success role at a SaaS company', 'Experience managing enterprise accounts', 'Excellent written and verbal English'] },
  { companyId: 'CO-1', title: 'DevOps Engineer', department: 'Engineering', location: 'Remote — APAC', workMode: 'REMOTE', employmentType: 'FULL_TIME', status: 'Open', openings: 1, candidates: 27, candidateNames: ['Htet Aung', 'Zin Mar'], postedAt: '2026-08-28', tags: ['Kubernetes', 'AWS', 'Terraform'], requirements: ['4+ years running Kubernetes in production', 'Hands-on AWS experience', 'Infrastructure-as-code experience with Terraform'] },
  { companyId: 'CO-1', title: 'Marketing Content Lead', department: 'Marketing', location: 'Yangon, MM', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Draft', openings: 1, candidates: 0, candidateNames: [], postedAt: '2026-09-12', tags: ['Content', 'SEO'], requirements: [] },
  { companyId: 'CO-2', title: 'QA Automation Engineer', department: 'Engineering', location: 'Ho Chi Minh, VN', workMode: 'ON_SITE', employmentType: 'FULL_TIME', status: 'Open', openings: 2, candidates: 34, candidateNames: ['Linn Htet', 'Su Myat', 'Kyi Kyi'], postedAt: '2026-07-19', tags: ['Playwright', 'CI'], requirements: ['3+ years of test automation experience', 'Hands-on Playwright or similar E2E tooling', 'Experience wiring tests into a CI pipeline'] },
  { companyId: 'CO-1', title: 'Finance Analyst', department: 'Finance', location: 'Singapore', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Paused', openings: 1, candidates: 12, candidateNames: ['Aye Myat'], postedAt: '2026-06-02', tags: ['FP&A', 'Excel'], requirements: ['2+ years in FP&A or a similar finance role', 'Advanced Excel modeling skills', "Bachelor's degree in Finance, Accounting, or Economics"] },
  { companyId: 'CO-1', title: 'UX Researcher', department: 'Design', location: 'Remote — APAC', workMode: 'REMOTE', employmentType: 'PART_TIME', status: 'Open', openings: 1, candidates: 19, candidateNames: ['Chan Myae', 'Hla Hla'], postedAt: '2026-09-05', tags: ['Research', 'Interviews'], requirements: ['3+ years of UX research experience', 'Comfortable running and synthesizing qualitative interviews', 'Available part-time, APAC hours'] },
  { companyId: 'CO-1', title: 'Engineering Manager', department: 'Engineering', location: 'Yangon, MM', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Open', openings: 1, candidates: 23, candidateNames: ['Ye Htut', 'Nwe Nwe'], postedAt: '2026-08-19', tags: ['Leadership', 'Senior'], requirements: ['2+ years managing an engineering team', 'Strong technical background as a former IC', 'Track record of shipping through other people'] },
  { companyId: 'CO-1', title: 'Sales Development Rep', department: 'Sales', location: 'Bangkok, TH', workMode: 'ON_SITE', employmentType: 'FULL_TIME', status: 'Open', openings: 4, candidates: 71, candidateNames: ['Min Thu', 'Ohnmar Kyaw', 'Sithu Aung', 'Ei Ei'], postedAt: '2026-08-08', tags: ['Outbound', 'B2B'], requirements: ['1+ years of outbound B2B sales experience', 'Comfortable with high call/email volume', 'Fluent English, additional regional languages a plus'] },
  { companyId: 'CO-1', title: 'Machine Learning Engineer', department: 'Data', location: 'Remote — Global', workMode: 'REMOTE', employmentType: 'FULL_TIME', status: 'Draft', openings: 2, candidates: 0, candidateNames: [], postedAt: '2026-09-16', tags: ['Python', 'ML', 'Senior'], requirements: [] },
  { companyId: 'CO-1', title: 'Technical Writer', department: 'Product', location: 'Remote — APAC', workMode: 'REMOTE', employmentType: 'CONTRACT', status: 'Open', openings: 1, candidates: 14, candidateNames: ['Thet Naing'], postedAt: '2026-08-30', tags: ['Docs', 'API'], requirements: ['2+ years writing developer-facing documentation', 'Comfortable reading API references and sample code', 'A writing sample or public portfolio'] },
  { companyId: 'CO-1', title: 'HR Operations Specialist', department: 'People', location: 'Yangon, MM', workMode: 'ON_SITE', employmentType: 'FULL_TIME', status: 'Closed', openings: 1, candidates: 41, candidateNames: ['Yee Mon', 'Pyae Sone'], postedAt: '2026-04-24', tags: ['HRIS', 'Payroll'], requirements: ['2+ years of HR operations or payroll experience', 'Familiarity with an HRIS platform', 'High attention to detail with sensitive data'] },
  { companyId: 'CO-2', title: 'Security Engineer', department: 'Engineering', location: 'Singapore', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Open', openings: 1, candidates: 16, candidateNames: ['Kyaw Swar', 'Thandar'], postedAt: '2026-09-09', tags: ['AppSec', 'Senior'], requirements: ['4+ years in application security', 'Experience running threat models and code audits', 'Comfortable partnering directly with product engineering teams'] },
  { companyId: 'CO-1', title: 'Product Manager, Growth', department: 'Product', location: 'Remote — APAC', workMode: 'REMOTE', employmentType: 'FULL_TIME', status: 'Open', openings: 1, candidates: 52, candidateNames: ['Han Zaw', 'Moe Thuzar', 'Aung Aung'], postedAt: '2026-07-11', tags: ['Growth', 'Analytics'], requirements: ['3+ years of product management experience', 'Comfortable running experiments and reading funnel analytics', 'Track record of owning a growth metric end to end'] },
  { companyId: 'CO-1', title: 'Support Engineer Intern', department: 'Customer', location: 'Yangon, MM', workMode: 'ON_SITE', employmentType: 'INTERNSHIP', status: 'Open', openings: 5, candidates: 88, candidateNames: ['Nyein Chan', 'Su Yee', 'Kaung Sat', 'Hsu Myat'], postedAt: '2026-09-02', tags: ['Internship', 'Support'], requirements: ['Currently pursuing a degree in CS or a related field', 'Comfortable troubleshooting technical issues over chat', 'Available for a 3-month on-site internship'] },
  { companyId: 'CO-2', title: 'Platform Engineer', department: 'Engineering', location: 'Remote — Global', workMode: 'REMOTE', employmentType: 'FULL_TIME', status: 'Paused', openings: 2, candidates: 29, candidateNames: ['Zay Yar', 'Myat Noe'], postedAt: '2026-06-27', tags: ['Go', 'Kubernetes'], requirements: ['4+ years building internal platform or infrastructure tooling', 'Production Go and Kubernetes experience', 'Comfortable owning a service other engineers depend on'] },
  { companyId: 'CO-1', title: 'Brand Designer', department: 'Marketing', location: 'Bangkok, TH', workMode: 'HYBRID', employmentType: 'PART_TIME', status: 'Draft', openings: 1, candidates: 0, candidateNames: [], postedAt: '2026-09-18', tags: ['Brand', 'Illustration'], requirements: [] },
  { companyId: 'CO-2', title: 'Solutions Architect', department: 'Sales', location: 'Kuala Lumpur, MY', workMode: 'HYBRID', employmentType: 'FULL_TIME', status: 'Open', openings: 1, candidates: 25, candidateNames: ['Win Naing', 'Cho Cho'], postedAt: '2026-08-12', tags: ['Pre-sales', 'Cloud'], requirements: ['4+ years in a pre-sales or solutions engineering role', 'Comfortable presenting technical architecture to customers', 'Cloud platform experience (AWS, GCP, or Azure)'] },
  { companyId: 'CO-1', title: 'Accountant', department: 'Finance', location: 'Yangon, MM', workMode: 'ON_SITE', employmentType: 'FULL_TIME', status: 'Closed', openings: 1, candidates: 37, candidateNames: ['Thin Thin', 'Soe Moe'], postedAt: '2026-05-06', tags: ['Ledger', 'Audit'], requirements: ['2+ years of general ledger or audit experience', "Bachelor's degree in Accounting", 'Familiarity with local statutory reporting requirements'] },
] as const;

// Matches `web/src/features/admin/candidates/data/candidates.ts` 1:1 (minus
// the mock's own `APP-####` ids, same reasoning as `JOBS` dropping
// `JOB-####`). `source` is written in its wire form (`CAREERS_PAGE`, …) per
// `schema.prisma`'s `CandidateSource` comment — the FE translates it back at
// `features/admin/candidates/api.ts`, the same boundary `WorkMode`/
// `EmploymentType` already use.
const CANDIDATES = [
  { companyId: 'CO-1', name: 'Aung Ko Latt', email: 'aungko.latt@example.com', role: 'Senior Frontend Engineer', department: 'Engineering', stage: 'Interview', source: 'REFERRAL', rating: 4, lastActivity: '2026-09-18', owner: 'Thura Zaw' },
  { companyId: 'CO-1', name: 'May Thu Aung', email: 'maythu.aung@example.com', role: 'Senior Frontend Engineer', department: 'Engineering', stage: 'Screening', source: 'LINKEDIN', rating: 3, lastActivity: '2026-09-17', owner: 'Thura Zaw' },
  { companyId: 'CO-1', name: 'Su Su Hlaing', email: 'susu.hlaing@example.com', role: 'Product Designer', department: 'Design', stage: 'Offer', source: 'CAREERS_PAGE', rating: 5, lastActivity: '2026-09-19', owner: 'Ei Phyu' },
  { companyId: 'CO-1', name: 'Kyaw Lin Htut', email: 'kyawlin.htut@example.com', role: 'Product Designer', department: 'Design', stage: 'Applied', source: 'JOB_BOARD', rating: 0, lastActivity: '2026-09-19', owner: 'Ei Phyu' },
  { companyId: 'CO-1', name: 'Zaw Min Tun', email: 'zawmin.tun@example.com', role: 'Backend Engineer, Payments', department: 'Engineering', stage: 'Interview', source: 'AGENCY', rating: 4, lastActivity: '2026-09-16', owner: 'Thura Zaw' },
  { companyId: 'CO-1', name: 'Hnin Wai Phyo', email: 'hninwai.phyo@example.com', role: 'Backend Engineer, Payments', department: 'Engineering', stage: 'Hired', source: 'REFERRAL', rating: 5, lastActivity: '2026-09-10', owner: 'Thura Zaw' },
  { companyId: 'CO-1', name: 'Tun Tun Oo', email: 'tuntun.oo@example.com', role: 'Backend Engineer, Payments', department: 'Engineering', stage: 'Rejected', source: 'JOB_BOARD', rating: 2, lastActivity: '2026-09-08', owner: 'Nay Lin' },
  { companyId: 'CO-1', name: 'Myo Set Paing', email: 'myoset.paing@example.com', role: 'Data Analyst', department: 'Data', stage: 'Screening', source: 'LINKEDIN', rating: 3, lastActivity: '2026-09-15', owner: 'Nay Lin' },
  { companyId: 'CO-1', name: 'Khin Khin Myint', email: 'khinkhin.myint@example.com', role: 'Data Analyst', department: 'Data', stage: 'Applied', source: 'CAREERS_PAGE', rating: 0, lastActivity: '2026-09-18', owner: 'Nay Lin' },
  { companyId: 'CO-1', name: 'Phyo Wai Yan', email: 'phyowai.yan@example.com', role: 'Talent Acquisition Partner', department: 'People', stage: 'Interview', source: 'REFERRAL', rating: 4, lastActivity: '2026-09-14', owner: 'Ei Phyu' },
  { companyId: 'CO-2', name: 'Kaung Myat Thu', email: 'kaungmyat.thu@example.com', role: 'Mobile Engineer (iOS)', department: 'Engineering', stage: 'Screening', source: 'AGENCY', rating: 3, lastActivity: '2026-09-13', owner: 'Thura Zaw' },
  { companyId: 'CO-2', name: 'Thiri Aung Naing', email: 'thiri.aungnaing@example.com', role: 'Mobile Engineer (iOS)', department: 'Engineering', stage: 'Offer', source: 'LINKEDIN', rating: 5, lastActivity: '2026-09-19', owner: 'Thura Zaw' },
  { companyId: 'CO-2', name: 'Sai Han Lin', email: 'saihan.lin@example.com', role: 'Mobile Engineer (iOS)', department: 'Engineering', stage: 'Applied', source: 'JOB_BOARD', rating: 0, lastActivity: '2026-09-20', owner: 'Nay Lin' },
  { companyId: 'CO-1', name: 'Htet Aung Kyaw', email: 'htetaung.kyaw@example.com', role: 'DevOps Engineer', department: 'Engineering', stage: 'Interview', source: 'REFERRAL', rating: 4, lastActivity: '2026-09-12', owner: 'Nay Lin' },
  { companyId: 'CO-1', name: 'Zin Mar Aye', email: 'zinmar.aye@example.com', role: 'DevOps Engineer', department: 'Engineering', stage: 'Rejected', source: 'AGENCY', rating: 2, lastActivity: '2026-09-05', owner: 'Nay Lin' },
  { companyId: 'CO-2', name: 'Linn Htet Naing', email: 'linnhtet.naing@example.com', role: 'QA Automation Engineer', department: 'Engineering', stage: 'Screening', source: 'CAREERS_PAGE', rating: 3, lastActivity: '2026-09-16', owner: 'Thura Zaw' },
  { companyId: 'CO-2', name: 'Su Myat Noe', email: 'sumyat.noe@example.com', role: 'QA Automation Engineer', department: 'Engineering', stage: 'Hired', source: 'REFERRAL', rating: 5, lastActivity: '2026-09-03', owner: 'Thura Zaw' },
  { companyId: 'CO-1', name: 'Chan Myae Thu', email: 'chanmyae.thu@example.com', role: 'UX Researcher', department: 'Design', stage: 'Applied', source: 'LINKEDIN', rating: 0, lastActivity: '2026-09-20', owner: 'Ei Phyu' },
  { companyId: 'CO-1', name: 'Ye Htut Khaung', email: 'yehtut.khaung@example.com', role: 'Engineering Manager', department: 'Engineering', stage: 'Interview', source: 'AGENCY', rating: 4, lastActivity: '2026-09-17', owner: 'Thura Zaw' },
  { companyId: 'CO-1', name: 'Nwe Nwe Soe', email: 'nwenwe.soe@example.com', role: 'Engineering Manager', department: 'Engineering', stage: 'Screening', source: 'REFERRAL', rating: 3, lastActivity: '2026-09-15', owner: 'Nay Lin' },
  { companyId: 'CO-1', name: 'Min Thu Kyaw', email: 'minthu.kyaw@example.com', role: 'Sales Development Rep', department: 'Sales', stage: 'Offer', source: 'JOB_BOARD', rating: 4, lastActivity: '2026-09-18', owner: 'Moe Moe' },
  { companyId: 'CO-1', name: 'Ohnmar Kyaw Win', email: 'ohnmar.kyawwin@example.com', role: 'Sales Development Rep', department: 'Sales', stage: 'Applied', source: 'CAREERS_PAGE', rating: 0, lastActivity: '2026-09-19', owner: 'Moe Moe' },
  { companyId: 'CO-1', name: 'Sithu Aung Myo', email: 'sithu.aungmyo@example.com', role: 'Sales Development Rep', department: 'Sales', stage: 'Rejected', source: 'LINKEDIN', rating: 1, lastActivity: '2026-09-02', owner: 'Moe Moe' },
  { companyId: 'CO-1', name: 'Thet Naing Win', email: 'thetnaing.win@example.com', role: 'Technical Writer', department: 'Product', stage: 'Screening', source: 'CAREERS_PAGE', rating: 3, lastActivity: '2026-09-14', owner: 'Ei Phyu' },
  { companyId: 'CO-2', name: 'Kyaw Swar Hein', email: 'kyawswar.hein@example.com', role: 'Security Engineer', department: 'Engineering', stage: 'Interview', source: 'REFERRAL', rating: 5, lastActivity: '2026-09-19', owner: 'Nay Lin' },
  { companyId: 'CO-1', name: 'Han Zaw Moe', email: 'hanzaw.moe@example.com', role: 'Product Manager, Growth', department: 'Product', stage: 'Offer', source: 'AGENCY', rating: 4, lastActivity: '2026-09-16', owner: 'Ei Phyu' },
  { companyId: 'CO-1', name: 'Moe Thuzar Lwin', email: 'moethuzar.lwin@example.com', role: 'Product Manager, Growth', department: 'Product', stage: 'Hired', source: 'REFERRAL', rating: 5, lastActivity: '2026-09-01', owner: 'Ei Phyu' },
  { companyId: 'CO-1', name: 'Nyein Chan Ko', email: 'nyeinchan.ko@example.com', role: 'Support Engineer Intern', department: 'Customer', stage: 'Applied', source: 'JOB_BOARD', rating: 0, lastActivity: '2026-09-20', owner: 'Moe Moe' },
  { companyId: 'CO-1', name: 'Hsu Myat Mon', email: 'hsumyat.mon@example.com', role: 'Support Engineer Intern', department: 'Customer', stage: 'Screening', source: 'CAREERS_PAGE', rating: 2, lastActivity: '2026-09-18', owner: 'Moe Moe' },
  { companyId: 'CO-2', name: 'Win Naing Soe', email: 'winnaing.soe@example.com', role: 'Solutions Architect', department: 'Sales', stage: 'Interview', source: 'LINKEDIN', rating: 4, lastActivity: '2026-09-15', owner: 'Nay Lin' },
] as const;

// Matches `web/src/features/admin/interviews/data/interviews.ts` 1:1 (minus
// `ITV-####`, same reasoning as `JOBS`/`CANDIDATES` dropping their own fake
// ids). The mock has no `companyId` at all (Interviews was still globally
// scoped there) — each row's is derived from `JOBS` by the same
// role-equals-job-title convention the mock's own sibling modules
// (`dashboard.ts`, `matching.ts`) already relied on. `type`/`status`/`mode`
// are written in wire form per `schema.prisma`'s comment.
const INTERVIEWS = [
  { companyId: 'CO-1', candidateName: 'Aung Ko Latt', role: 'Senior Frontend Engineer', type: 'TECHNICAL', status: 'AWAITING_FEEDBACK', mode: 'VIDEO', scheduledAt: '2026-09-18T10:30:00', durationMins: 60, panel: ['Thura Zaw', 'Nay Lin'], scorecardsSubmitted: 1 },
  { companyId: 'CO-1', candidateName: 'May Thu Aung', role: 'Senior Frontend Engineer', type: 'PHONE_SCREEN', status: 'COMPLETED', mode: 'PHONE', scheduledAt: '2026-09-15T09:00:00', durationMins: 30, panel: ['Ei Phyu'], scorecardsSubmitted: 1 },
  { companyId: 'CO-1', candidateName: 'Su Su Hlaing', role: 'Product Designer', type: 'FINAL_ROUND', status: 'COMPLETED', mode: 'ON_SITE', scheduledAt: '2026-09-17T14:00:00', durationMins: 90, panel: ['Ei Phyu', 'Moe Moe', 'Thura Zaw'], scorecardsSubmitted: 3 },
  { companyId: 'CO-1', candidateName: 'Zaw Min Tun', role: 'Backend Engineer, Payments', type: 'SYSTEM_DESIGN', status: 'SCHEDULED', mode: 'VIDEO', scheduledAt: '2026-09-23T11:00:00', durationMins: 75, panel: ['Thura Zaw', 'Htet Aung Kyaw'], scorecardsSubmitted: 0 },
  { companyId: 'CO-1', candidateName: 'Hnin Wai Phyo', role: 'Backend Engineer, Payments', type: 'FINAL_ROUND', status: 'COMPLETED', mode: 'ON_SITE', scheduledAt: '2026-09-09T13:30:00', durationMins: 90, panel: ['Thura Zaw', 'Nay Lin', 'Moe Moe'], scorecardsSubmitted: 3 },
  { companyId: 'CO-1', candidateName: 'Tun Tun Oo', role: 'Backend Engineer, Payments', type: 'TECHNICAL', status: 'NO_SHOW', mode: 'VIDEO', scheduledAt: '2026-09-08T16:00:00', durationMins: 60, panel: ['Nay Lin'], scorecardsSubmitted: 0 },
  { companyId: 'CO-1', candidateName: 'Myo Set Paing', role: 'Data Analyst', type: 'PHONE_SCREEN', status: 'COMPLETED', mode: 'PHONE', scheduledAt: '2026-09-14T10:00:00', durationMins: 30, panel: ['Nay Lin'], scorecardsSubmitted: 1 },
  { companyId: 'CO-1', candidateName: 'Phyo Wai Yan', role: 'Talent Acquisition Partner', type: 'CULTURE_FIT', status: 'AWAITING_FEEDBACK', mode: 'VIDEO', scheduledAt: '2026-09-16T15:30:00', durationMins: 45, panel: ['Ei Phyu', 'Moe Moe'], scorecardsSubmitted: 1 },
  { companyId: 'CO-2', candidateName: 'Kaung Myat Thu', role: 'Mobile Engineer (iOS)', type: 'TECHNICAL', status: 'SCHEDULED', mode: 'VIDEO', scheduledAt: '2026-09-22T09:30:00', durationMins: 60, panel: ['Thura Zaw', 'Linn Htet Naing'], scorecardsSubmitted: 0 },
  { companyId: 'CO-2', candidateName: 'Thiri Aung Naing', role: 'Mobile Engineer (iOS)', type: 'FINAL_ROUND', status: 'COMPLETED', mode: 'ON_SITE', scheduledAt: '2026-09-18T13:00:00', durationMins: 90, panel: ['Thura Zaw', 'Ei Phyu'], scorecardsSubmitted: 2 },
  { companyId: 'CO-1', candidateName: 'Htet Aung Kyaw', role: 'DevOps Engineer', type: 'SYSTEM_DESIGN', status: 'AWAITING_FEEDBACK', mode: 'VIDEO', scheduledAt: '2026-09-12T11:30:00', durationMins: 75, panel: ['Nay Lin', 'Thura Zaw'], scorecardsSubmitted: 1 },
  { companyId: 'CO-1', candidateName: 'Zin Mar Aye', role: 'DevOps Engineer', type: 'PHONE_SCREEN', status: 'CANCELLED', mode: 'PHONE', scheduledAt: '2026-09-04T10:00:00', durationMins: 30, panel: ['Nay Lin'], scorecardsSubmitted: 0 },
  { companyId: 'CO-2', candidateName: 'Linn Htet Naing', role: 'QA Automation Engineer', type: 'TECHNICAL', status: 'COMPLETED', mode: 'VIDEO', scheduledAt: '2026-09-16T14:30:00', durationMins: 60, panel: ['Thura Zaw', 'Su Myat Noe'], scorecardsSubmitted: 2 },
  { companyId: 'CO-2', candidateName: 'Su Myat Noe', role: 'QA Automation Engineer', type: 'FINAL_ROUND', status: 'COMPLETED', mode: 'ON_SITE', scheduledAt: '2026-09-02T15:00:00', durationMins: 90, panel: ['Thura Zaw', 'Moe Moe', 'Nay Lin'], scorecardsSubmitted: 3 },
  { companyId: 'CO-1', candidateName: 'Ye Htut Khaung', role: 'Engineering Manager', type: 'CULTURE_FIT', status: 'SCHEDULED', mode: 'ON_SITE', scheduledAt: '2026-09-24T10:00:00', durationMins: 60, panel: ['Moe Moe', 'Ei Phyu'], scorecardsSubmitted: 0 },
  { companyId: 'CO-1', candidateName: 'Ye Htut Khaung', role: 'Engineering Manager', type: 'SYSTEM_DESIGN', status: 'AWAITING_FEEDBACK', mode: 'VIDEO', scheduledAt: '2026-09-17T11:00:00', durationMins: 75, panel: ['Thura Zaw', 'Nay Lin'], scorecardsSubmitted: 1 },
  { companyId: 'CO-1', candidateName: 'Nwe Nwe Soe', role: 'Engineering Manager', type: 'PHONE_SCREEN', status: 'COMPLETED', mode: 'PHONE', scheduledAt: '2026-09-15T16:00:00', durationMins: 30, panel: ['Nay Lin'], scorecardsSubmitted: 1 },
  { companyId: 'CO-1', candidateName: 'Min Thu Kyaw', role: 'Sales Development Rep', type: 'FINAL_ROUND', status: 'COMPLETED', mode: 'VIDEO', scheduledAt: '2026-09-18T09:00:00', durationMins: 60, panel: ['Moe Moe', 'Win Naing Soe'], scorecardsSubmitted: 2 },
  { companyId: 'CO-1', candidateName: 'Ohnmar Kyaw Win', role: 'Sales Development Rep', type: 'PHONE_SCREEN', status: 'SCHEDULED', mode: 'PHONE', scheduledAt: '2026-09-21T14:00:00', durationMins: 30, panel: ['Moe Moe'], scorecardsSubmitted: 0 },
  { companyId: 'CO-1', candidateName: 'Sithu Aung Myo', role: 'Sales Development Rep', type: 'CULTURE_FIT', status: 'CANCELLED', mode: 'VIDEO', scheduledAt: '2026-09-01T11:00:00', durationMins: 45, panel: ['Moe Moe'], scorecardsSubmitted: 0 },
  { companyId: 'CO-1', candidateName: 'Thet Naing Win', role: 'Technical Writer', type: 'TECHNICAL', status: 'AWAITING_FEEDBACK', mode: 'VIDEO', scheduledAt: '2026-09-13T15:00:00', durationMins: 60, panel: ['Ei Phyu', 'Thet Naing Win'], scorecardsSubmitted: 1 },
  { companyId: 'CO-2', candidateName: 'Kyaw Swar Hein', role: 'Security Engineer', type: 'SYSTEM_DESIGN', status: 'SCHEDULED', mode: 'VIDEO', scheduledAt: '2026-09-25T13:30:00', durationMins: 75, panel: ['Nay Lin', 'Htet Aung Kyaw'], scorecardsSubmitted: 0 },
  { companyId: 'CO-1', candidateName: 'Han Zaw Moe', role: 'Product Manager, Growth', type: 'FINAL_ROUND', status: 'AWAITING_FEEDBACK', mode: 'ON_SITE', scheduledAt: '2026-09-16T10:30:00', durationMins: 90, panel: ['Ei Phyu', 'Moe Moe', 'Nay Lin'], scorecardsSubmitted: 2 },
  { companyId: 'CO-1', candidateName: 'Moe Thuzar Lwin', role: 'Product Manager, Growth', type: 'FINAL_ROUND', status: 'COMPLETED', mode: 'ON_SITE', scheduledAt: '2026-08-31T14:00:00', durationMins: 90, panel: ['Ei Phyu', 'Moe Moe'], scorecardsSubmitted: 2 },
  { companyId: 'CO-1', candidateName: 'Hsu Myat Mon', role: 'Support Engineer Intern', type: 'PHONE_SCREEN', status: 'SCHEDULED', mode: 'PHONE', scheduledAt: '2026-09-22T16:30:00', durationMins: 30, panel: ['Moe Moe'], scorecardsSubmitted: 0 },
  { companyId: 'CO-2', candidateName: 'Win Naing Soe', role: 'Solutions Architect', type: 'TECHNICAL', status: 'COMPLETED', mode: 'VIDEO', scheduledAt: '2026-09-14T11:30:00', durationMins: 60, panel: ['Nay Lin', 'Thura Zaw'], scorecardsSubmitted: 2 },
] as const;

// Matches `web/src/features/admin/offers/data/offers.ts` 1:1 (minus
// `OFR-####`, same reasoning as `JOBS`/`CANDIDATES`/`INTERVIEWS` dropping
// their own fake ids). The mock has no `companyId` either — each row's is
// derived from `JOBS` by the same role-equals-job-title convention
// `INTERVIEWS` already used. `status` is written in wire form per
// `schema.prisma`'s `OfferStatus` comment; `currency` isn't listed since it
// always defaults to `"USD"`.
const OFFERS = [
  { companyId: 'CO-1', candidateName: 'Su Su Hlaing', role: 'Product Designer', department: 'Design', baseSalary: 72000, equity: '0.05%', startDate: '2026-10-12', status: 'SENT', approvers: ['Ei Phyu', 'Moe Moe'], approvalsReceived: 2, owner: 'Ei Phyu', updatedAt: '2026-09-19' },
  { companyId: 'CO-2', candidateName: 'Thiri Aung Naing', role: 'Mobile Engineer (iOS)', department: 'Engineering', baseSalary: 88000, equity: '0.08%', startDate: '2026-10-05', status: 'PENDING_APPROVAL', approvers: ['Thura Zaw', 'Nay Lin', 'Moe Moe'], approvalsReceived: 1, owner: 'Thura Zaw', updatedAt: '2026-09-18' },
  { companyId: 'CO-1', candidateName: 'Min Thu Kyaw', role: 'Sales Development Rep', department: 'Sales', baseSalary: 46000, equity: '—', startDate: '2026-10-01', status: 'SENT', approvers: ['Moe Moe'], approvalsReceived: 1, owner: 'Moe Moe', updatedAt: '2026-09-18' },
  { companyId: 'CO-1', candidateName: 'Han Zaw Moe', role: 'Product Manager, Growth', department: 'Product', baseSalary: 95000, equity: '0.12%', startDate: '2026-11-02', status: 'PENDING_APPROVAL', approvers: ['Ei Phyu', 'Moe Moe', 'Nay Lin'], approvalsReceived: 2, owner: 'Ei Phyu', updatedAt: '2026-09-17' },
  { companyId: 'CO-1', candidateName: 'Hnin Wai Phyo', role: 'Backend Engineer, Payments', department: 'Engineering', baseSalary: 92000, equity: '0.10%', startDate: '2026-09-28', status: 'ACCEPTED', approvers: ['Thura Zaw', 'Nay Lin'], approvalsReceived: 2, owner: 'Thura Zaw', updatedAt: '2026-09-10' },
  { companyId: 'CO-2', candidateName: 'Su Myat Noe', role: 'QA Automation Engineer', department: 'Engineering', baseSalary: 64000, equity: '0.03%', startDate: '2026-09-21', status: 'ACCEPTED', approvers: ['Thura Zaw'], approvalsReceived: 1, owner: 'Thura Zaw', updatedAt: '2026-09-03' },
  { companyId: 'CO-1', candidateName: 'Moe Thuzar Lwin', role: 'Product Manager, Growth', department: 'Product', baseSalary: 98000, equity: '0.14%', startDate: '2026-09-14', status: 'ACCEPTED', approvers: ['Ei Phyu', 'Moe Moe'], approvalsReceived: 2, owner: 'Ei Phyu', updatedAt: '2026-09-01' },
  { companyId: 'CO-1', candidateName: 'Aung Ko Latt', role: 'Senior Frontend Engineer', department: 'Engineering', baseSalary: 90000, equity: '0.09%', startDate: '2026-10-19', status: 'DRAFT', approvers: ['Thura Zaw', 'Nay Lin'], approvalsReceived: 0, owner: 'Thura Zaw', updatedAt: '2026-09-19' },
  { companyId: 'CO-2', candidateName: 'Kyaw Swar Hein', role: 'Security Engineer', department: 'Engineering', baseSalary: 96000, equity: '0.10%', startDate: '2026-11-09', status: 'DRAFT', approvers: ['Nay Lin', 'Moe Moe'], approvalsReceived: 0, owner: 'Nay Lin', updatedAt: '2026-09-20' },
  { companyId: 'CO-1', candidateName: 'Ye Htut Khaung', role: 'Engineering Manager', department: 'Engineering', baseSalary: 110000, equity: '0.18%', startDate: '2026-11-16', status: 'PENDING_APPROVAL', approvers: ['Thura Zaw', 'Moe Moe', 'Nay Lin'], approvalsReceived: 1, owner: 'Thura Zaw', updatedAt: '2026-09-17' },
  { companyId: 'CO-1', candidateName: 'Phyo Wai Yan', role: 'Talent Acquisition Partner', department: 'People', baseSalary: 58000, equity: '0.02%', startDate: '2026-10-12', status: 'SENT', approvers: ['Ei Phyu'], approvalsReceived: 1, owner: 'Ei Phyu', updatedAt: '2026-09-16' },
  { companyId: 'CO-2', candidateName: 'Win Naing Soe', role: 'Solutions Architect', department: 'Sales', baseSalary: 86000, equity: '0.06%', startDate: '2026-10-26', status: 'SENT', approvers: ['Nay Lin', 'Moe Moe'], approvalsReceived: 2, owner: 'Nay Lin', updatedAt: '2026-09-15' },
  { companyId: 'CO-1', candidateName: 'Htet Aung Kyaw', role: 'DevOps Engineer', department: 'Engineering', baseSalary: 84000, equity: '0.07%', startDate: '2026-10-19', status: 'PENDING_APPROVAL', approvers: ['Nay Lin', 'Thura Zaw'], approvalsReceived: 1, owner: 'Nay Lin', updatedAt: '2026-09-14' },
  { companyId: 'CO-2', candidateName: 'Linn Htet Naing', role: 'QA Automation Engineer', department: 'Engineering', baseSalary: 62000, equity: '0.03%', startDate: '2026-10-05', status: 'DECLINED', approvers: ['Thura Zaw'], approvalsReceived: 1, owner: 'Thura Zaw', updatedAt: '2026-09-11' },
  { companyId: 'CO-1', candidateName: 'Tun Tun Oo', role: 'Backend Engineer, Payments', department: 'Engineering', baseSalary: 80000, equity: '0.05%', startDate: '2026-09-28', status: 'DECLINED', approvers: ['Nay Lin'], approvalsReceived: 1, owner: 'Nay Lin', updatedAt: '2026-09-06' },
  { companyId: 'CO-1', candidateName: 'Zin Mar Aye', role: 'DevOps Engineer', department: 'Engineering', baseSalary: 78000, equity: '0.05%', startDate: '2026-09-14', status: 'EXPIRED', approvers: ['Nay Lin'], approvalsReceived: 1, owner: 'Nay Lin', updatedAt: '2026-08-29' },
  { companyId: 'CO-1', candidateName: 'Sithu Aung Myo', role: 'Sales Development Rep', department: 'Sales', baseSalary: 44000, equity: '—', startDate: '2026-09-07', status: 'EXPIRED', approvers: ['Moe Moe'], approvalsReceived: 1, owner: 'Moe Moe', updatedAt: '2026-08-25' },
  { companyId: 'CO-1', candidateName: 'Thet Naing Win', role: 'Technical Writer', department: 'Product', baseSalary: 52000, equity: '—', startDate: '2026-10-12', status: 'DRAFT', approvers: ['Ei Phyu'], approvalsReceived: 0, owner: 'Ei Phyu', updatedAt: '2026-09-18' },
  { companyId: 'CO-1', candidateName: 'Nwe Nwe Soe', role: 'Engineering Manager', department: 'Engineering', baseSalary: 105000, equity: '0.16%', startDate: '2026-11-23', status: 'DRAFT', approvers: ['Thura Zaw', 'Moe Moe'], approvalsReceived: 0, owner: 'Nay Lin', updatedAt: '2026-09-16' },
  { companyId: 'CO-1', candidateName: 'Hsu Myat Mon', role: 'Support Engineer Intern', department: 'Customer', baseSalary: 18000, equity: '—', startDate: '2026-10-05', status: 'SENT', approvers: ['Moe Moe'], approvalsReceived: 1, owner: 'Moe Moe', updatedAt: '2026-09-19' },
  { companyId: 'CO-1', candidateName: 'Myo Set Paing', role: 'Data Analyst', department: 'Data', baseSalary: 60000, equity: '0.02%', startDate: '2026-10-26', status: 'PENDING_APPROVAL', approvers: ['Nay Lin', 'Moe Moe'], approvalsReceived: 0, owner: 'Nay Lin', updatedAt: '2026-09-15' },
  { companyId: 'CO-2', candidateName: 'Kaung Myat Thu', role: 'Mobile Engineer (iOS)', department: 'Engineering', baseSalary: 82000, equity: '0.07%', startDate: '2026-11-02', status: 'DRAFT', approvers: ['Thura Zaw'], approvalsReceived: 0, owner: 'Thura Zaw', updatedAt: '2026-09-20' },
  { companyId: 'CO-1', candidateName: 'May Thu Aung', role: 'Senior Frontend Engineer', department: 'Engineering', baseSalary: 86000, equity: '0.08%', startDate: '2026-10-19', status: 'SENT', approvers: ['Thura Zaw', 'Nay Lin'], approvalsReceived: 2, owner: 'Thura Zaw', updatedAt: '2026-09-17' },
  { companyId: 'CO-1', candidateName: 'Chan Myae Thu', role: 'UX Researcher', department: 'Design', baseSalary: 40000, equity: '—', startDate: '2026-10-12', status: 'ACCEPTED', approvers: ['Ei Phyu'], approvalsReceived: 1, owner: 'Ei Phyu', updatedAt: '2026-09-13' },
] as const;

// Matches `web/src/features/admin/onboarding/data/hires.ts` 1:1 (minus
// `HIR-####`, same reasoning as every prior module dropping its own fake
// ids). The mock has no `companyId` either — each row's is derived from
// `JOBS` by the same role-equals-job-title convention `INTERVIEWS`/`OFFERS`
// already used. `status`/`hrisSync` are written in wire form per
// `schema.prisma`'s `OnboardingStatus`/`HrisSync` comments.
const HIRES = [
  { companyId: 'CO-1', name: 'Hnin Wai Phyo', role: 'Backend Engineer, Payments', department: 'Engineering', startDate: '2026-09-28', status: 'READY_FOR_DAY_ONE', tasksCompleted: 11, tasksTotal: 12, documentsReceived: 4, documentsRequired: 4, owner: 'Moe Moe', hrisSync: 'SYNCED' },
  { companyId: 'CO-2', name: 'Su Myat Noe', role: 'QA Automation Engineer', department: 'Engineering', startDate: '2026-09-21', status: 'COMPLETED', tasksCompleted: 12, tasksTotal: 12, documentsReceived: 4, documentsRequired: 4, owner: 'Moe Moe', hrisSync: 'SYNCED' },
  { companyId: 'CO-1', name: 'Moe Thuzar Lwin', role: 'Product Manager, Growth', department: 'Product', startDate: '2026-09-14', status: 'COMPLETED', tasksCompleted: 14, tasksTotal: 14, documentsReceived: 5, documentsRequired: 5, owner: 'Ei Phyu', hrisSync: 'SYNCED' },
  { companyId: 'CO-1', name: 'Chan Myae Thu', role: 'UX Researcher', department: 'Design', startDate: '2026-10-12', status: 'IN_PROGRESS', tasksCompleted: 6, tasksTotal: 11, documentsReceived: 2, documentsRequired: 4, owner: 'Ei Phyu', hrisSync: 'PENDING' },
  { companyId: 'CO-1', name: 'Su Su Hlaing', role: 'Product Designer', department: 'Design', startDate: '2026-10-12', status: 'PRE_BOARDING', tasksCompleted: 2, tasksTotal: 12, documentsReceived: 1, documentsRequired: 4, owner: 'Ei Phyu', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-1', name: 'Min Thu Kyaw', role: 'Sales Development Rep', department: 'Sales', startDate: '2026-10-01', status: 'IN_PROGRESS', tasksCompleted: 7, tasksTotal: 10, documentsReceived: 3, documentsRequired: 3, owner: 'Moe Moe', hrisSync: 'PENDING' },
  { companyId: 'CO-2', name: 'Win Naing Soe', role: 'Solutions Architect', department: 'Sales', startDate: '2026-10-26', status: 'PRE_BOARDING', tasksCompleted: 1, tasksTotal: 12, documentsReceived: 0, documentsRequired: 4, owner: 'Nay Lin', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-1', name: 'Phyo Wai Yan', role: 'Talent Acquisition Partner', department: 'People', startDate: '2026-10-12', status: 'IN_PROGRESS', tasksCompleted: 5, tasksTotal: 11, documentsReceived: 2, documentsRequired: 4, owner: 'Ei Phyu', hrisSync: 'PENDING' },
  { companyId: 'CO-1', name: 'Hsu Myat Mon', role: 'Support Engineer Intern', department: 'Customer', startDate: '2026-10-05', status: 'BLOCKED', tasksCompleted: 3, tasksTotal: 9, documentsReceived: 1, documentsRequired: 3, owner: 'Moe Moe', hrisSync: 'FAILED' },
  { companyId: 'CO-1', name: 'May Thu Aung', role: 'Senior Frontend Engineer', department: 'Engineering', startDate: '2026-10-19', status: 'PRE_BOARDING', tasksCompleted: 0, tasksTotal: 12, documentsReceived: 0, documentsRequired: 4, owner: 'Thura Zaw', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-2', name: 'Thiri Aung Naing', role: 'Mobile Engineer (iOS)', department: 'Engineering', startDate: '2026-10-05', status: 'IN_PROGRESS', tasksCompleted: 8, tasksTotal: 12, documentsReceived: 4, documentsRequired: 4, owner: 'Thura Zaw', hrisSync: 'PENDING' },
  { companyId: 'CO-1', name: 'Ye Htut Khaung', role: 'Engineering Manager', department: 'Engineering', startDate: '2026-11-16', status: 'PRE_BOARDING', tasksCompleted: 0, tasksTotal: 15, documentsReceived: 0, documentsRequired: 5, owner: 'Thura Zaw', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-1', name: 'Han Zaw Moe', role: 'Product Manager, Growth', department: 'Product', startDate: '2026-11-02', status: 'PRE_BOARDING', tasksCompleted: 2, tasksTotal: 14, documentsReceived: 1, documentsRequired: 5, owner: 'Ei Phyu', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-1', name: 'Htet Aung Kyaw', role: 'DevOps Engineer', department: 'Engineering', startDate: '2026-10-19', status: 'IN_PROGRESS', tasksCompleted: 4, tasksTotal: 12, documentsReceived: 2, documentsRequired: 4, owner: 'Nay Lin', hrisSync: 'PENDING' },
  { companyId: 'CO-2', name: 'Kyaw Swar Hein', role: 'Security Engineer', department: 'Engineering', startDate: '2026-11-09', status: 'PRE_BOARDING', tasksCompleted: 1, tasksTotal: 13, documentsReceived: 0, documentsRequired: 4, owner: 'Nay Lin', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-1', name: 'Myo Set Paing', role: 'Data Analyst', department: 'Data', startDate: '2026-10-26', status: 'BLOCKED', tasksCompleted: 2, tasksTotal: 11, documentsReceived: 1, documentsRequired: 4, owner: 'Nay Lin', hrisSync: 'FAILED' },
  { companyId: 'CO-1', name: 'Thet Naing Win', role: 'Technical Writer', department: 'Product', startDate: '2026-10-12', status: 'IN_PROGRESS', tasksCompleted: 6, tasksTotal: 9, documentsReceived: 3, documentsRequired: 3, owner: 'Ei Phyu', hrisSync: 'PENDING' },
  { companyId: 'CO-2', name: 'Kaung Myat Thu', role: 'Mobile Engineer (iOS)', department: 'Engineering', startDate: '2026-11-02', status: 'PRE_BOARDING', tasksCompleted: 0, tasksTotal: 12, documentsReceived: 0, documentsRequired: 4, owner: 'Thura Zaw', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-1', name: 'Nwe Nwe Soe', role: 'Engineering Manager', department: 'Engineering', startDate: '2026-11-23', status: 'PRE_BOARDING', tasksCompleted: 0, tasksTotal: 15, documentsReceived: 0, documentsRequired: 5, owner: 'Nay Lin', hrisSync: 'NOT_STARTED' },
  { companyId: 'CO-2', name: 'Linn Htet Naing', role: 'QA Automation Engineer', department: 'Engineering', startDate: '2026-09-07', status: 'COMPLETED', tasksCompleted: 12, tasksTotal: 12, documentsReceived: 4, documentsRequired: 4, owner: 'Thura Zaw', hrisSync: 'SYNCED' },
  { companyId: 'CO-1', name: 'Zaw Min Tun', role: 'Backend Engineer, Payments', department: 'Engineering', startDate: '2026-10-05', status: 'READY_FOR_DAY_ONE', tasksCompleted: 11, tasksTotal: 12, documentsReceived: 4, documentsRequired: 4, owner: 'Thura Zaw', hrisSync: 'SYNCED' },
  { companyId: 'CO-1', name: 'Ohnmar Kyaw Win', role: 'Sales Development Rep', department: 'Sales', startDate: '2026-09-14', status: 'COMPLETED', tasksCompleted: 10, tasksTotal: 10, documentsReceived: 3, documentsRequired: 3, owner: 'Moe Moe', hrisSync: 'SYNCED' },
] as const;

const SEED_PASSWORD = 'Password123!';

/**
 * `createdAt` derivation for Analytics (see `web/…/analytics/data/analytics.ts`).
 * Candidates/offers/hires still in flight are recent by construction — they
 * *are* the current pipeline/queue, so their `createdAt` sits a small,
 * stage-appropriate distance before whatever timestamp they already carry
 * (`lastActivity`/`updatedAt`/`startDate`). Records that reached a resolved
 * state (Hired/Rejected, Accepted/Declined/Expired/Withdrawn, Completed)
 * represent *closed-out* pipeline runs that accumulate over a longer real
 * window, so those get a larger base offset plus a per-row stagger (a
 * running counter over just the resolved rows, in seed order) so they land
 * across many different months rather than clustering near today — that
 * spread is what gives the Analytics screen's "Last 6 months" vs "Last 12
 * months" filter genuine variation instead of showing identical numbers
 * either way.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

function daysBefore(date: Date, days: number): Date {
  return new Date(date.getTime() - days * DAY_MS);
}

const CANDIDATE_ACTIVE_OFFSET_DAYS: Record<string, number> = {
  Applied: 3,
  Screening: 9,
  Interview: 18,
  Offer: 27,
};
const CANDIDATE_TERMINAL_BASE_DAYS: Record<string, number> = { Hired: 40, Rejected: 20 };
const CANDIDATE_TERMINAL_STAGGER_DAYS = 55;

let candidateTerminalIndex = 0;
function candidateCreatedAt(stage: string, lastActivity: string): Date {
  const base = new Date(lastActivity);
  const terminalBase = CANDIDATE_TERMINAL_BASE_DAYS[stage];
  if (terminalBase !== undefined) {
    return daysBefore(base, terminalBase + candidateTerminalIndex++ * CANDIDATE_TERMINAL_STAGGER_DAYS);
  }
  return daysBefore(base, CANDIDATE_ACTIVE_OFFSET_DAYS[stage] ?? 5);
}

const OFFER_LIVE_OFFSET_DAYS: Record<string, number> = {
  DRAFT: 2,
  PENDING_APPROVAL: 6,
  SENT: 10,
};
const OFFER_RESOLVED_BASE_DAYS = 30;
const OFFER_RESOLVED_STAGGER_DAYS = 35;

let offerResolvedIndex = 0;
function offerCreatedAt(status: string, updatedAt: string): Date {
  const base = new Date(updatedAt);
  const liveOffset = OFFER_LIVE_OFFSET_DAYS[status];
  if (liveOffset !== undefined) return daysBefore(base, liveOffset);
  return daysBefore(base, OFFER_RESOLVED_BASE_DAYS + offerResolvedIndex++ * OFFER_RESOLVED_STAGGER_DAYS);
}

// Non-`COMPLETED` hires (onboarding still live) get their offset from *now*,
// not `startDate` — `startDate` is frequently in the future (onboarding
// hasn't started yet), and a small fixed offset before a future date still
// lands in the future almost every time, which would collapse nearly every
// live hire onto the same clamped-to-today value instead of spreading them
// out. Anchoring on `now` plus a rotating stagger avoids that regardless of
// how far out `startDate` is.
const HIRE_LIVE_BASE_DAYS_BEFORE_NOW: Record<string, number> = {
  PRE_BOARDING: 4,
  IN_PROGRESS: 12,
  READY_FOR_DAY_ONE: 18,
  BLOCKED: 15,
  CANCELLED: 10,
};
const HIRE_LIVE_STAGGER_DAYS = 6;
const HIRE_LIVE_STAGGER_BUCKETS = 8;
const HIRE_COMPLETED_BASE_DAYS = 45;
const HIRE_COMPLETED_STAGGER_DAYS = 70;

let hireLiveIndex = 0;
let hireCompletedIndex = 0;
function hireCreatedAt(status: string, startDate: string, now: Date): Date {
  if (status === 'COMPLETED') {
    // `COMPLETED` implies `startDate` already passed, so offsetting from it
    // (with a per-row stagger, same reasoning as the other resolved-state
    // spreads above) needs no clamp — it can't land in the future.
    return daysBefore(new Date(startDate), HIRE_COMPLETED_BASE_DAYS + hireCompletedIndex++ * HIRE_COMPLETED_STAGGER_DAYS);
  }
  const base = HIRE_LIVE_BASE_DAYS_BEFORE_NOW[status] ?? 8;
  const stagger = (hireLiveIndex++ % HIRE_LIVE_STAGGER_BUCKETS) * HIRE_LIVE_STAGGER_DAYS;
  return daysBefore(now, base + stagger);
}

/** `scheduledAt` is always booked ahead of time, but a fixed offset before it
 * can still land in the future for an interview scheduled far out — same
 * clamp reasoning as `hireCreatedAt`. Not consumed by Analytics today, added
 * only for schema consistency across every resource module. */
/**
 * The `scheduledAt` literals above are wall-clock times in Myanmar — "10:30"
 * means 10:30 to the recruiter reading the screen in Yangon. `new Date()` on
 * a naive string reads it in whatever timezone the seeding process happens to
 * run in (UTC inside the API container, ICT on a laptop), so the same seed
 * produced different instants depending on where it ran, and every seeded
 * interview rendered 6.5 hours late in the browser.
 *
 * Pinning the offset makes the literal mean one instant everywhere.
 */
const MYANMAR_OFFSET = '+06:30';

function myanmarLocal(naive: string): Date {
  return new Date(`${naive}${MYANMAR_OFFSET}`);
}

function interviewCreatedAt(scheduledAt: string): Date {
  const candidate = daysBefore(myanmarLocal(scheduledAt), 5);
  const cutoff = daysBefore(new Date(), 1);
  return candidate < cutoff ? candidate : cutoff;
}


/**
 * When a seeded offer went out, and when it came back.
 *
 * `Offer.sentAt`/`decidedAt` exist because `status` carries no date and
 * `updatedAt` moves on any edit, so "offers sent this quarter" was not a
 * question the data could answer. Real rows are never backfilled — a
 * guessed date that looks exact is worse than an absent one — but these
 * rows are fabricated demo data, where the dates are chosen rather than
 * inferred. Without them the whole Activity section of the analytics
 * screen reads zero on a fresh install, which looks like a broken feature
 * rather than an empty account.
 */
const OFFER_SETTLED_STATUSES = new Set(['ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN']);

/**
 * A settled offer's send date is anchored to when it was *answered*, not to
 * when it was drafted.
 *
 * `offerCreatedAt` spreads resolved offers 30, 65, 100… days before their
 * `updatedAt`, deliberately, so they land across different months. Dating
 * the send from there would say candidates took five months to answer an
 * offer, and the median response time — a headline number on the analytics
 * screen — would be nonsense. A week or two before the answer is what the
 * number is supposed to look like.
 */
const OFFER_RESPONSE_WINDOWS_DAYS = [7, 12, 17] as const;

let offerSentIndex = 0;
function offerSentAt(status: string, createdAt: Date, decidedAt: Date | null): Date | null {
  // A draft has not reached the candidate, and one still going through
  // approvals has not either.
  if (status === 'DRAFT' || status === 'PENDING_APPROVAL') return null;

  const earliest = daysAfter(createdAt, 1);
  if (!decidedAt) return earliest;

  const window = OFFER_RESPONSE_WINDOWS_DAYS[offerSentIndex++ % OFFER_RESPONSE_WINDOWS_DAYS.length];
  const sent = daysBefore(decidedAt, window);
  // Never before the offer existed, however the two dates were generated.
  return sent > earliest ? sent : earliest;
}

function offerDecidedAt(status: string, updatedAt: string): Date | null {
  return OFFER_SETTLED_STATUSES.has(status) ? new Date(updatedAt) : null;
}

function daysAfter(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

/**
 * The stage history a seeded candidate would have accumulated.
 *
 * Every history-derived metric on the analytics screen reads
 * `CandidateStageEvent` — the funnel, time-in-stage, time-to-hire,
 * rejection reasons — and the seed wrote none, so all of them rendered
 * zero on demo data however much the rest of the account was populated.
 * The funnel exists precisely to tell "interviewed then rejected" apart
 * from "never interviewed", and with no trail it cannot tell them apart
 * either.
 *
 * Rejections are varied by index rather than all landing at the same
 * depth, because a funnel where every rejection happens at Screening has
 * no shape to read.
 */
const REJECTION_DEPTHS = [1, 2, 3] as const;
const REJECTION_REASONS_BY_DEPTH = ['FailedScreening', 'FailedInterview', 'DeclinedOffer'] as const;
const HAPPY_PATH = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'] as const;

function stageTrail(
  stage: string,
  createdAt: Date,
  lastActivity: Date,
  index: number,
): { fromStage: string | null; toStage: string; createdAt: Date; authorName: string; reason?: string }[] {
  let path: string[];
  let reason: string | undefined;

  if (stage === 'Rejected') {
    const depth = REJECTION_DEPTHS[index % REJECTION_DEPTHS.length];
    path = [...HAPPY_PATH.slice(0, depth), 'Rejected'];
    reason = REJECTION_REASONS_BY_DEPTH[index % REJECTION_REASONS_BY_DEPTH.length];
  } else {
    const end = HAPPY_PATH.indexOf(stage as (typeof HAPPY_PATH)[number]);
    path = [...HAPPY_PATH.slice(0, end + 1)];
  }

  // Spread evenly between the two dates the candidate row already carries,
  // so a trail never contradicts its own `createdAt`/`lastActivity`.
  const span = Math.max(0, lastActivity.getTime() - createdAt.getTime());
  const step = path.length > 1 ? span / (path.length - 1) : 0;

  return path.map((toStage, position) => ({
    fromStage: position === 0 ? null : path[position - 1],
    toStage,
    createdAt: new Date(createdAt.getTime() + step * position),
    // The first row is written by the app when the candidate appears;
    // every move after it was somebody's decision.
    authorName: position === 0 ? 'System' : 'Seed data',
    ...(toStage === 'Rejected' && reason ? { reason } : {}),
  }));
}


/**
 * Slides the whole demo dataset forward so its newest record lands on today.
 *
 * The fixtures are written with fixed dates (August–September 2026). Time
 * passes and they do not, so every "This month", "Last 30 days" and current-
 * quarter view of a demo account eventually reads zero — not because the
 * analytics are wrong but because the data stopped. A reporting screen whose
 * date filters all show nothing is indistinguishable from a broken one.
 *
 * **Scoped to the two seeded companies by id.** This is the only part of the
 * seed that rewrites rows it did not just create, so it is deliberately
 * narrow: real companies registered through the app are never touched,
 * whatever database this runs against. That matters because the seed is run
 * on live installs to top up demo accounts.
 *
 * Idempotent by anchoring rather than shifting: the offset is measured from
 * the current newest record each time, so a second run computes zero and
 * changes nothing. A blind "+60 days" would march the data into the future
 * every time anyone ran it.
 *
 * Every date on a row moves by the same offset, so relationships survive —
 * an offer is still sent before it is answered, a hire still starts after
 * the offer that created it.
 */
const DEMO_COMPANY_IDS = COMPANIES.map((company) => company.id);
/** The fixture candidates. `candidate@careerhub.io` — the portal applicant
 * the seed creates through the apply flow — is deliberately excluded: it is
 * written fresh on every run and is therefore always current, so including
 * it would pin the anchor to today and leave the rest of the dataset where
 * it was. It is left where it is for the same reason. */
const FIXTURE_CANDIDATE_EMAIL = '%@example.com';

async function realignDemoDates(now: Date): Promise<void> {
  // The anchor is the newest thing that has *already happened* among the
  // tables that go stale — not just the newest candidate.
  //
  // Shifting by "now minus the newest candidate" alone pushed offers that
  // were answered more recently into next year: an offer with a
  // `decidedAt` in the future is a candidate who replied before they were
  // asked. Taking the latest past-dated value anywhere guarantees the
  // shift lands the dataset on today without carrying anything past it.
  //
  // Forward-looking dates are not considered and are expected to stay in
  // the future: a start date, an interview slot and a response deadline
  // are all things that have not happened yet.
  const [candidates, offers] = await Promise.all([
    prisma.candidate.aggregate({
      where: { companyId: { in: DEMO_COMPANY_IDS }, email: { endsWith: '@example.com' } },
      _max: { lastActivity: true },
    }),
    // Fixture offers only. The portal candidate's offer is written fresh
    // against `now` on every run, so including it would pin the anchor to
    // today and stop the dataset ever being moved — the same trap the
    // hires fell into. Fixture rows carry no `candidateId`.
    prisma.offer.aggregate({
      where: { companyId: { in: DEMO_COMPANY_IDS }, candidateId: null },
      _max: { decidedAt: true, sentAt: true },
    }),
  ]);

  // Hires are deliberately not consulted and not moved. `hireCreatedAt`
  // already dates the live ones from `now` on every run, so they never go
  // stale — but including them would pin the anchor to today and leave the
  // tables that *do* go stale exactly where they were. That is the bug this
  // function existed to fix and reintroduced the first time it was written.
  const anchors = [
    candidates._max.lastActivity,
    offers._max.decidedAt,
    offers._max.sentAt,
  ].filter((date): date is Date => date !== null);

  if (anchors.length === 0) {
    console.log('Skipping demo date realignment — no seeded records.');
    return;
  }
  const anchor = new Date(Math.max(...anchors.map((date) => date.getTime())));

  const days = Math.floor((now.getTime() - anchor.getTime()) / (24 * 60 * 60 * 1000));
  if (days <= 0) {
    console.log('Demo dates are already current.');
    return;
  }

  const ids = DEMO_COMPANY_IDS;
  await prisma.$transaction([
    prisma.$executeRaw`
      UPDATE "jobs" SET
        "postedAt"    = "postedAt"    + make_interval(days => ${days}::int),
        "createdAt"   = "createdAt"   + make_interval(days => ${days}::int),
        "closingDate" = "closingDate" + make_interval(days => ${days}::int),
        "archivedAt"  = "archivedAt"  + make_interval(days => ${days}::int)
      WHERE "companyId" = ANY(${ids})`,
    prisma.$executeRaw`
      UPDATE "candidates" SET
        "lastActivity" = "lastActivity" + make_interval(days => ${days}::int),
        "createdAt"    = "createdAt"    + make_interval(days => ${days}::int),
        "withdrawnAt"  = "withdrawnAt"  + make_interval(days => ${days}::int)
      WHERE "companyId" = ANY(${ids}) AND "email" LIKE ${FIXTURE_CANDIDATE_EMAIL}`,
    // Reached through the candidate — stage events carry no company of
    // their own, and must move with the candidate they belong to or the
    // funnel would disagree with the pipeline.
    prisma.$executeRaw`
      UPDATE "candidate_stage_events" SET
        "createdAt" = "createdAt" + make_interval(days => ${days}::int)
      WHERE "candidateId" IN (
        SELECT "id" FROM "candidates"
        WHERE "companyId" = ANY(${ids}) AND "email" LIKE ${FIXTURE_CANDIDATE_EMAIL})`,
    prisma.$executeRaw`
      UPDATE "interviews" SET
        "scheduledAt"    = "scheduledAt"    + make_interval(days => ${days}::int),
        "createdAt"      = "createdAt"      + make_interval(days => ${days}::int),
        "reminderSentAt" = "reminderSentAt" + make_interval(days => ${days}::int)
      WHERE "companyId" = ANY(${ids}) AND "candidateId" IS NULL`,
    prisma.$executeRaw`
      UPDATE "offers" SET
        "startDate"      = "startDate"      + make_interval(days => ${days}::int),
        "createdAt"      = "createdAt"      + make_interval(days => ${days}::int),
        "expiresAt"      = "expiresAt"      + make_interval(days => ${days}::int),
        "reminderSentAt" = "reminderSentAt" + make_interval(days => ${days}::int),
        "sentAt"         = "sentAt"         + make_interval(days => ${days}::int),
        "decidedAt"      = "decidedAt"      + make_interval(days => ${days}::int)
      WHERE "companyId" = ANY(${ids}) AND "candidateId" IS NULL`,
  ]);

  console.log(`Moved the demo dataset forward ${days} days so it ends today.`);
}

async function main() {
  const passwordHash = await argon2.hash(SEED_PASSWORD);
  const now = new Date();

  for (const company of COMPANIES) {
    await prisma.company.upsert({
      where: { id: company.id },
      update: {},
      // Demo companies are fully set up: approved by the platform *and*
      // on a live membership. Seeding them as NEVER_MEMBER would leave
      // every demo login staring at a plan picker.
      create: {
        ...company,
        status: 'Active',
        membershipStatus: 'ACTIVE',
        activePlan: company.plan,
        membershipActivatedAt: now,
      },
    });
  }

  // Every company gets the same 6 fixed rows — `PipelineStageConfig` never
  // adds or removes a stage, only a company's own label/order for one. Kept
  // idempotent via the `[companyId, stage]` unique key, same reasoning as the
  // `COMPANIES` upsert above.
  for (const company of COMPANIES) {
    for (const config of CANONICAL_PIPELINE_STAGES) {
      await prisma.pipelineStageConfig.upsert({
        where: { companyId_stage: { companyId: company.id, stage: config.stage } },
        update: {},
        create: { companyId: company.id, ...config },
      });
    }
  }

  for (const member of STAFF) {
    await prisma.user.upsert({
      where: { email: member.email },
      update: {},
      create: {
        email: member.email,
        name: member.name,
        passwordHash,
        type: 'STAFF',
        staffRole: member.role,
        companyId: 'CO-1',
        status: 'Active',
        // Demo accounts skip the confirm-your-email step — nobody can read
        // mail sent to `@careerhub.io`, and an unverified seeded candidate
        // couldn't apply to anything.
        emailVerifiedAt: new Date(),
      },
    });
  }

  await prisma.user.upsert({
    where: { email: 'operator@careerhub.io' },
    update: {},
    create: {
      email: 'operator@careerhub.io',
      name: 'Platform Operator',
      passwordHash,
      type: 'PLATFORM_OPERATOR',
      status: 'Active',
      emailVerifiedAt: new Date(),
    },
  });

  // No natural unique business key on `Job` to `upsert` against — guarded by
  // a count instead, since this is a one-shot dev bootstrap, not a repeated
  // migration. Re-running against an already-seeded DB just skips this block.
  const existingJobCount = await prisma.job.count();
  if (existingJobCount === 0) {
    await prisma.job.createMany({
      data: JOBS.map((job) => ({
        ...job,
        postedAt: new Date(job.postedAt),
        // A job's post date already *is* its creation date — no separate
        // offset needed, unlike the resolved-vs-live records below.
        createdAt: new Date(job.postedAt),
        candidateNames: [...job.candidateNames],
        tags: [...job.tags],
        requirements: [...job.requirements],
      })),
    });
  } else {
    console.log(`Skipping job seed — ${existingJobCount} jobs already exist.`);
  }

  // Same count-guard pattern as `Job` — no natural unique key, one-shot
  // bootstrap only.
  const existingCandidateCount = await prisma.candidate.count();
  if (existingCandidateCount === 0) {
    await prisma.candidate.createMany({
      data: CANDIDATES.map((candidate) => ({
        ...candidate,
        lastActivity: new Date(candidate.lastActivity),
        createdAt: candidateCreatedAt(candidate.stage, candidate.lastActivity),
      })),
    });
  } else {
    console.log(
      `Skipping candidate seed — ${existingCandidateCount} candidates already exist.`,
    );
  }

  /**
   * The stage history behind every history-derived metric.
   *
   * Guarded on the seeded candidates specifically rather than on the table,
   * so a database that already holds them — every existing dev and demo
   * install — gets the trail added rather than skipped. Candidates created
   * through the app write their own events and are untouched.
   */
  const seededCandidates = await prisma.candidate.findMany({
    where: { email: { endsWith: '@example.com' }, stageEvents: { none: {} } },
    select: { id: true, stage: true, createdAt: true, lastActivity: true },
    orderBy: { createdAt: 'asc' },
  });
  if (seededCandidates.length > 0) {
    await prisma.candidateStageEvent.createMany({
      data: seededCandidates.flatMap((candidate, index) =>
        stageTrail(candidate.stage, candidate.createdAt, candidate.lastActivity, index).map(
          (event) => ({
            candidateId: candidate.id,
            fromStage: event.fromStage as never,
            toStage: event.toStage as never,
            createdAt: event.createdAt,
            authorName: event.authorName,
            reason: (event.reason ?? null) as never,
          }),
        ),
      ),
    });
    console.log(`Seeded a stage history for ${seededCandidates.length} candidates.`);
  } else {
    console.log('Skipping stage history — seeded candidates already have one.');
  }

  // Same count-guard pattern as `Job`/`Candidate`.
  const existingInterviewCount = await prisma.interview.count();
  if (existingInterviewCount === 0) {
    await prisma.interview.createMany({
      data: INTERVIEWS.map((interview) => ({
        ...interview,
        scheduledAt: myanmarLocal(interview.scheduledAt),
        createdAt: interviewCreatedAt(interview.scheduledAt),
        panel: [...interview.panel],
      })),
    });
  } else {
    console.log(
      `Skipping interview seed — ${existingInterviewCount} interviews already exist.`,
    );
  }

  // Same count-guard pattern as `Job`/`Candidate`/`Interview`.
  const existingOfferCount = await prisma.offer.count();
  if (existingOfferCount === 0) {
    await prisma.offer.createMany({
      data: OFFERS.map((offer) => {
        const createdAt = offerCreatedAt(offer.status, offer.updatedAt);
        return {
          ...offer,
          startDate: new Date(offer.startDate),
          approvers: [...offer.approvers],
          updatedAt: new Date(offer.updatedAt),
          createdAt,
          sentAt: offerSentAt(offer.status, createdAt, offerDecidedAt(offer.status, offer.updatedAt)),
          decidedAt: offerDecidedAt(offer.status, offer.updatedAt),
        };
      }),
    });
  } else {
    console.log(`Skipping offer seed — ${existingOfferCount} offers already exist.`);

    /**
     * Demo offers written before `sentAt`/`decidedAt` existed. Scoped to
     * the seeded companies by id, because real offers are deliberately
     * never backfilled — a guessed date that looks exact is worse than an
     * absent one, and the API reports how many it cannot date. These rows
     * are fabricated, so there is nothing to guess at.
     */
    const undated = await prisma.offer.findMany({
      where: {
        companyId: { in: COMPANIES.map((company) => company.id) },
        sentAt: null,
        status: { notIn: ['DRAFT', 'PENDING_APPROVAL'] },
      },
      select: { id: true, status: true, createdAt: true, updatedAt: true },
    });
    for (const offer of undated) {
      const decidedAt = offerDecidedAt(offer.status, offer.updatedAt.toISOString());
      await prisma.offer.update({
        where: { id: offer.id },
        data: { sentAt: offerSentAt(offer.status, offer.createdAt, decidedAt), decidedAt },
      });
    }
    if (undated.length > 0) {
      console.log(`Dated ${undated.length} seeded offers that predate sentAt/decidedAt.`);
    }
  }

  // Same count-guard pattern as `Job`/`Candidate`/`Interview`/`Offer`.
  const existingHireCount = await prisma.hire.count();
  if (existingHireCount === 0) {
    await prisma.hire.createMany({
      data: HIRES.map((hire) => ({
        ...hire,
        startDate: new Date(hire.startDate),
        createdAt: hireCreatedAt(hire.status, hire.startDate, now),
      })),
    });
  } else {
    console.log(`Skipping hire seed — ${existingHireCount} hires already exist.`);
  }

  // Gives the seeker portal (`/portal`) something real to show without
  // manually clicking through signup → apply → save first — same reasoning
  // every other module's seed already gives a working demo account. Upserts
  // on each row's natural unique key, so this is safe whether
  // `candidate@careerhub.io` already exists (it's also reachable through the
  // real self-registration flow) or not.
  const seededCandidateUser = await prisma.user.upsert({
    where: { email: 'candidate@careerhub.io' },
    update: {},
    create: {
      email: 'candidate@careerhub.io',
      name: 'Thandar Kyaw',
      passwordHash,
      type: 'CANDIDATE',
      status: 'Active',
      emailVerifiedAt: new Date(),
    },
  });

  /**
   * The job seeker's own side of the product, populated.
   *
   * The seed used to give this account a single application sitting at
   * Applied. That is enough to prove the apply flow works and far too
   * little to show the portal: the applications list, the timeline, the
   * interviews page and the offers page all rendered as empty states, so
   * half the product demonstrated as though it did nothing. These are the
   * same five stages an employer sees on the pipeline, seen from the other
   * side.
   */
  const SEEKER_APPLICATIONS = [
    { title: 'Senior Frontend Engineer', stage: 'Applied'    as const, daysAgo: 3 },
    { title: 'DevOps Engineer',          stage: 'Screening'  as const, daysAgo: 18 },
    { title: 'Product Designer',         stage: 'Interview'  as const, daysAgo: 31 },
    { title: 'Backend Engineer, Payments', stage: 'Offer'    as const, daysAgo: 44 },
    { title: 'Data Analyst',             stage: 'Rejected'   as const, daysAgo: 57 },
  ];

  const seekerCandidates = new Map<string, { id: string; companyId: string; department: string }>();
  for (const [index, app] of SEEKER_APPLICATIONS.entries()) {
    const job = await prisma.job.findFirst({ where: { companyId: 'CO-1', title: app.title } });
    if (!job) continue;
    const appliedAt = daysBefore(now, app.daysAgo);

    const candidate = await prisma.candidate.upsert({
      where: { userId_jobId: { userId: seededCandidateUser.id, jobId: job.id } },
      update: {},
      create: {
        companyId: job.companyId,
        jobId: job.id,
        userId: seededCandidateUser.id,
        name: seededCandidateUser.name,
        email: seededCandidateUser.email,
        role: job.title,
        department: job.department,
        stage: app.stage,
        owner: index % 2 === 0 ? 'Ei Phyu' : 'Thura Zaw',
        source: 'CAREERS_PAGE',
        createdAt: appliedAt,
        lastActivity: daysBefore(now, Math.max(1, Math.floor(app.daysAgo / 3))),
      },
    });
    seekerCandidates.set(app.title, {
      id: candidate.id, companyId: job.companyId, department: job.department,
    });

    // The trail the timeline reads. Written only when there is none, so a
    // re-run neither duplicates it nor overwrites real history.
    const existing = await prisma.candidateStageEvent.count({ where: { candidateId: candidate.id } });
    if (existing === 0) {
      await prisma.candidateStageEvent.createMany({
        data: stageTrail(app.stage, appliedAt, candidate.lastActivity, index).map((event) => ({
          candidateId: candidate.id,
          fromStage: event.fromStage as never,
          toStage: event.toStage as never,
          createdAt: event.createdAt,
          authorName: event.authorName,
          reason: (event.reason ?? null) as never,
        })),
      });
    }
  }

  // An interview the candidate can see on their own Interviews page.
  const interviewFor = seekerCandidates.get('Product Designer');
  if (interviewFor) {
    const already = await prisma.interview.findFirst({ where: { candidateId: interviewFor.id } });
    if (!already) {
      await prisma.interview.create({
        data: {
          companyId: interviewFor.companyId,
          candidateId: interviewFor.id,
          candidateName: seededCandidateUser.name,
          role: 'Product Designer',
          type: 'FINAL_ROUND',
          status: 'SCHEDULED',
          mode: 'VIDEO',
          scheduledAt: daysAfter(now, 4),
          durationMins: 60,
          panel: ['Ei Phyu', 'Moe Moe'],
          meetingLink: 'https://meet.example.com/careerhub-demo',
        },
      });
    }
  }

  // And an offer awaiting their answer, so the Offers page has its two
  // decisive buttons to show rather than an empty state.
  const offerFor = seekerCandidates.get('Backend Engineer, Payments');
  if (offerFor) {
    const already = await prisma.offer.findFirst({ where: { candidateId: offerFor.id } });
    if (!already) {
      const sentAt = daysBefore(now, 2);
      await prisma.offer.create({
        data: {
          companyId: offerFor.companyId,
          candidateId: offerFor.id,
          candidateName: seededCandidateUser.name,
          role: 'Backend Engineer, Payments',
          department: offerFor.department,
          baseSalary: 92000,
          currency: 'USD',
          equity: '0.10%',
          startDate: daysAfter(now, 45),
          status: 'SENT',
          approvers: ['Thura Zaw', 'Nay Lin'],
          approvalsReceived: 2,
          owner: 'Thura Zaw',
          createdAt: daysBefore(now, 4),
          sentAt,
          expiresAt: daysAfter(now, 5),
        },
      });
    }
  }

  const seededSaveJob = await prisma.job.findFirst({
    where: { companyId: 'CO-1', title: 'Product Designer' },
  });
  if (seededSaveJob) {
    await prisma.savedJob.upsert({
      where: { userId_jobId: { userId: seededCandidateUser.id, jobId: seededSaveJob.id } },
      update: {},
      create: { userId: seededCandidateUser.id, jobId: seededSaveJob.id },
    });
  }

  // Last, so it also moves anything the steps above just created.
  await realignDemoDates(now);

  console.log(`Seed complete. Every seeded account's password is "${SEED_PASSWORD}".`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
