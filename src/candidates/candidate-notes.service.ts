import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { CandidateNote } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { CreateNoteDto } from './dto/create-note.dto.js';
import { CandidatesService } from './candidates.service.js';

export type NoteView = CandidateNote & { isMine: boolean };

/**
 * A recruiter's running commentary on a candidate — the thing every ATS has
 * and this one did not, so what was said about someone between rounds lived
 * in people's heads.
 *
 * Notes are company-visible by design, not private to their author: the
 * point is that the next person to open the drawer sees the context.
 */
@Injectable()
export class CandidateNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly candidates: CandidatesService,
  ) {}

  /** Scoped through `CandidatesService.findOne`, so a caller can only reach
   * notes on a candidate their own company owns. */
  async list(user: AuthenticatedUser, candidateId: string): Promise<NoteView[]> {
    await this.candidates.findOne(user, candidateId);
    const rows = await this.prisma.candidateNote.findMany({
      where: { candidateId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({ ...row, isMine: row.authorId === user.sub }));
  }

  async create(
    user: AuthenticatedUser,
    candidateId: string,
    dto: CreateNoteDto,
  ): Promise<NoteView> {
    await this.candidates.findOne(user, candidateId);

    const author = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.sub },
      select: { name: true },
    });

    const note = await this.prisma.candidateNote.create({
      data: {
        candidateId,
        authorId: user.sub,
        // Denormalized so the note still reads correctly if the account goes.
        authorName: author.name,
        body: dto.body,
      },
    });

    // A note is activity: it moves the candidate up a list sorted by it.
    await this.prisma.candidate.update({
      where: { id: candidateId },
      data: { lastActivity: new Date() },
    });

    return { ...note, isMine: true };
  }

  /** Authors delete their own notes; nobody edits or deletes someone else's,
   * which is what keeps the thread trustworthy as a record. */
  async remove(user: AuthenticatedUser, candidateId: string, noteId: string): Promise<void> {
    await this.candidates.findOne(user, candidateId);

    const existing = await this.prisma.candidateNote.findFirst({
      where: { id: noteId, candidateId },
    });
    if (!existing) throw new NotFoundException('Note not found.');
    if (existing.authorId !== user.sub) {
      throw new ForbiddenException('You can only remove your own note.');
    }

    await this.prisma.candidateNote.delete({ where: { id: existing.id } });
  }
}
