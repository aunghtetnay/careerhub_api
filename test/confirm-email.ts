import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Registration now leaves an account unverified, and `POST /portal/jobs/:id/
 * apply` requires a confirmed address. Every spec that registers a candidate
 * and then applies has to get past that gate.
 *
 * The raw verify token is never stored — only its SHA-256 hash — so a test
 * can't fish the emailed link out of the database and follow it. Confirming
 * the row directly is exactly what following the link amounts to, and keeps
 * the gate itself tested in one place (`auth.e2e-spec`) rather than
 * re-tested incidentally by every other suite.
 */
export async function confirmEmail(app: INestApplication<App>, userId: string): Promise<void> {
  await app.get(PrismaService).user.update({
    where: { id: userId },
    data: { emailVerifiedAt: new Date() },
  });
}
