import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Scorecard } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { SubmitScorecardDto } from './dto/submit-scorecard.dto.js';
import { InterviewsService } from './interviews.service.js';

export type ScorecardView = Omit<Scorecard, 'authorId'> & { authorId: string | null; isMine: boolean };

/**
 * Interview feedback. `Interview.scorecardsSubmitted` used to be a bare
 * counter a recruiter typed into by hand, so "Awaiting feedback" meant
 * nothing and the INTERVIEWER role had nothing to do. The counter is still
 * there — the grid reads it without joining — but it is now derived: every
 * write here recounts the rows and writes the total back, so the two can't
 * drift.
 */
@Injectable()
export class ScorecardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly interviews: InterviewsService,
  ) {}

  /** Scoped through `InterviewsService.findOne`, so a caller can only ever
   * reach scorecards on an interview their own company owns. */
  async list(user: AuthenticatedUser, interviewId: string): Promise<ScorecardView[]> {
    await this.interviews.findOne(user, interviewId);
    const rows = await this.prisma.scorecard.findMany({
      where: { interviewId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({ ...row, isMine: row.authorId === user.sub }));
  }

  /** Upsert, not create: a second submission by the same interviewer edits
   * their first rather than stacking a contradictory second verdict. */
  async submit(
    user: AuthenticatedUser,
    interviewId: string,
    dto: SubmitScorecardDto,
  ): Promise<ScorecardView> {
    await this.interviews.findOne(user, interviewId);

    const author = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.sub },
      select: { name: true },
    });

    const saved = await this.prisma.scorecard.upsert({
      where: { interviewId_authorId: { interviewId, authorId: user.sub } },
      create: {
        interviewId,
        authorId: user.sub,
        authorName: author.name,
        rating: dto.rating,
        recommendation: dto.recommendation,
        notes: dto.notes,
      },
      update: {
        rating: dto.rating,
        recommendation: dto.recommendation,
        notes: dto.notes,
      },
    });

    await this.syncCount(interviewId);
    return { ...saved, isMine: true };
  }

  /** An interviewer may withdraw their own verdict; nobody may delete
   * someone else's. */
  async remove(user: AuthenticatedUser, interviewId: string, scorecardId: string): Promise<void> {
    await this.interviews.findOne(user, interviewId);

    const existing = await this.prisma.scorecard.findFirst({
      where: { id: scorecardId, interviewId },
    });
    if (!existing) throw new NotFoundException('Scorecard not found.');
    if (existing.authorId !== user.sub) {
      throw new ForbiddenException('You can only remove your own scorecard.');
    }

    await this.prisma.scorecard.delete({ where: { id: existing.id } });
    await this.syncCount(interviewId);
  }

  private async syncCount(interviewId: string): Promise<void> {
    const scorecardsSubmitted = await this.prisma.scorecard.count({ where: { interviewId } });
    await this.prisma.interview.update({
      where: { id: interviewId },
      data: { scorecardsSubmitted },
    });
  }
}
