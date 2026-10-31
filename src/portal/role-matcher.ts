import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { GeminiService } from '../ai/gemini.service.js';

/** How well one job title fits what the candidate is after. `relevance` is
 * 0–100; `matchedRole` is the candidate's own wording it matched, so the UI
 * can say "Matches your role: Frontend Developer". */
export type RoleMatch = { relevance: number; matchedRole: string };

export type RoleMatchResult = {
  /** Keyed by job title exactly as posted. Titles with no meaningful match
   * are absent, not zero. */
  byTitle: Map<string, RoleMatch>;
  source: 'ai' | 'rules';
};

/** Below this, a title is treated as unrelated. */
export const MIN_RELEVANCE = 40;

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

/** Words that change seniority, not the role — "Senior Frontend Developer"
 * and "Frontend Developer" are the same job family. */
const SENIORITY = new Set([
  'senior', 'sr', 'junior', 'jr', 'lead', 'principal', 'staff', 'head', 'intern', 'trainee',
  'associate', 'mid', 'level', 'i', 'ii', 'iii',
]);

/** Words nearly every title has — on their own they don't make two roles
 * the same ("Frontend Developer" is not "Backend Developer"). */
const GENERIC = new Set([
  'developer', 'engineer', 'manager', 'officer', 'specialist', 'executive', 'assistant',
  'coordinator', 'representative', 'consultant', 'and', 'of', 'the', 'for',
]);

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          relevance: { type: 'integer' },
          matchedRole: { type: 'string' },
        },
        required: ['index', 'relevance', 'matchedRole'],
      },
    },
  },
  required: ['matches'],
} as const;

/**
 * Decides which job titles fit a candidate's target roles — the fuzzy part of
 * recommendations. What a recruiter types ("Sr. Front-End Engineer (React)")
 * and what a candidate types ("frontend develper") rarely share a substring,
 * which is all the old matcher could see.
 *
 * Gemini does the judging when configured; only role strings and job titles
 * are sent — no names, emails or anything else about the candidate. Results
 * are cached on the exact (roles, titles) pair, so an unchanged board costs
 * one call per distinct set of roles, not one per page view. Without a key,
 * or when the call fails, a local typo- and seniority-tolerant matcher
 * answers instead, so recommendations never go blank because of the AI.
 */
@Injectable()
export class RoleMatcher {
  private readonly cache = new Map<string, { at: number; value: Map<string, RoleMatch> }>();

  constructor(private readonly gemini: GeminiService) {}

  async match(roles: string[], titles: string[]): Promise<RoleMatchResult> {
    const cleanRoles = unique(roles.map((role) => role.trim()).filter(Boolean));
    const cleanTitles = unique(titles);
    if (cleanRoles.length === 0 || cleanTitles.length === 0) {
      return { byTitle: new Map(), source: 'rules' };
    }

    if (this.gemini.isConfigured) {
      const key = cacheKey(cleanRoles, cleanTitles);
      const hit = this.cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { byTitle: hit.value, source: 'ai' };

      const fromAi = await this.askGemini(cleanRoles, cleanTitles);
      if (fromAi) {
        this.remember(key, fromAi);
        return { byTitle: fromAi, source: 'ai' };
      }
    }
    return { byTitle: matchLocally(cleanRoles, cleanTitles), source: 'rules' };
  }

  private async askGemini(roles: string[], titles: string[]): Promise<Map<string, RoleMatch> | null> {
    const prompt = [
      'You match a job seeker to job postings on a recruiting site in Myanmar.',
      'The seeker typed the target roles below. They may contain typos, abbreviations, informal',
      'wording, or Burmese. Recruiters wrote the job titles and often add seniority or tech',
      'stack words.',
      '',
      'Score every job title for how well it fits ANY of the target roles, 0-100:',
      '- 90-100: the same role. Ignore seniority (Senior/Junior/Lead), typos, spelling variants',
      '  (Front-end/Frontend/FE), and stack-specific names for the same job',
      '  (e.g. "React Developer" is a Frontend Developer).',
      '- 60-89: a closely related role the seeker could plausibly do (e.g. Full-stack for Frontend).',
      '- below 40: unrelated. Do not stretch; shared generic words like "Developer" or "Manager"',
      '  alone do not make a match.',
      'Return only titles scoring 40 or more. "index" is the number in front of the title.',
      '"matchedRole" is the target role it matched, copied exactly as the seeker typed it.',
      '',
      'Target roles:',
      ...roles.map((role) => `- ${role}`),
      '',
      'Job titles:',
      ...titles.map((title, index) => `${index}. ${title}`),
    ].join('\n');

    const result = await this.gemini.generateJson<{
      matches: { index: number; relevance: number; matchedRole: string }[];
    }>(prompt, RESPONSE_SCHEMA);
    if (!result || !Array.isArray(result.matches)) return null;

    const byTitle = new Map<string, RoleMatch>();
    for (const entry of result.matches) {
      const title = titles[entry.index];
      if (title === undefined) continue;
      const relevance = Math.max(0, Math.min(100, Math.round(entry.relevance)));
      if (relevance < MIN_RELEVANCE) continue;
      // Guard against the model inventing a role the seeker never typed.
      const matchedRole =
        roles.find((role) => role.toLowerCase() === entry.matchedRole?.trim().toLowerCase()) ??
        roles[0];
      byTitle.set(title, { relevance, matchedRole });
    }
    return byTitle;
  }

  private remember(key: string, value: Map<string, RoleMatch>) {
    // Map iteration is insertion order, so the first key is the oldest.
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { at: Date.now(), value });
  }
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}

function cacheKey(roles: string[], titles: string[]): string {
  const normalized = JSON.stringify([
    roles.map((role) => role.toLowerCase()).sort(),
    [...titles].sort(),
  ]);
  return createHash('sha256').update(normalized).digest('hex');
}

/** Lowercased words with punctuation and seniority removed —
 * "Sr. Front-End Developer" → ["front", "end", "developer"]. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter((word) => word.length > 0 && !SENIORITY.has(word));
}

/** Classic edit distance, capped early — only small distances matter here. */
function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      rowMin = Math.min(rowMin, current[j]);
    }
    if (rowMin > cap) return cap + 1;
    previous = current;
  }
  return previous[b.length];
}

/** One typo allowed from five letters, two from nine — "develper" still
 * reads as "developer", "java" never reads as "jira". */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const allowed = Math.min(a.length, b.length) >= 9 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0;
  return allowed > 0 && editDistance(a, b, allowed) <= allowed;
}

/**
 * The no-AI fallback: the share of a role's words found (typo-tolerantly) in
 * the title, after dropping seniority words and gluing "front end" into
 * "frontend" so either spelling matches. "Frontend Develper" vs "Senior
 * Frontend Developer" → 100. It can't know that "React Developer" is a
 * frontend job — that's what the AI path is for.
 */
export function matchLocally(roles: string[], titles: string[]): Map<string, RoleMatch> {
  const glue = (list: string[]) => {
    const joined = list.join(' ').replace(/\bfront end\b/g, 'frontend').replace(/\bback end\b/g, 'backend');
    return joined.split(' ').filter(Boolean);
  };

  const byTitle = new Map<string, RoleMatch>();
  for (const title of titles) {
    const titleWords = glue(words(title));
    let best: RoleMatch | null = null;
    for (const role of roles) {
      const roleWords = glue(words(role));
      if (roleWords.length === 0) continue;
      const has = (word: string) => titleWords.some((candidate) => sameWord(word, candidate));
      const core = roleWords.filter((word) => !GENERIC.has(word));
      let relevance: number;
      if (core.length === 0) {
        // The role is nothing but generic words ("Developer") — a plain share.
        relevance = Math.round((roleWords.filter(has).length / roleWords.length) * 100);
      } else {
        const coreShare = core.filter(has).length / core.length;
        const allFound = roleWords.every(has);
        // Every distinctive word present → the same role; only some → partial,
        // scaled so a single missing core word lands below a full match.
        relevance = coreShare === 1 ? (allFound ? 100 : 85) : Math.round(coreShare * 70);
      }
      if (relevance >= MIN_RELEVANCE && (!best || relevance > best.relevance)) {
        best = { relevance, matchedRole: role };
      }
    }
    if (best) byTitle.set(title, best);
  }
  return byTitle;
}
