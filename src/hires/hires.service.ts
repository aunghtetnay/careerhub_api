import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Hire } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { CreateHireDto } from './dto/create-hire.dto.js';
import type { QueryHiresDto } from './dto/query-hires.dto.js';
import type { UpdateHireDto } from './dto/update-hire.dto.js';

@Injectable()
export class HiresService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthenticatedUser, query: QueryHiresDto): Promise<Hire[]> {
    const companyId = this.resolveCompanyId(user, query.companyId);
    return this.prisma.hire.findMany({
      where: { companyId, ...(query.status ? { status: query.status } : {}) },
      orderBy: { startDate: 'asc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string, companyIdParam?: string): Promise<Hire> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    const hire = await this.prisma.hire.findFirst({ where: { id, companyId } });
    if (!hire) throw new NotFoundException('Hire not found.');
    return hire;
  }

  async create(user: AuthenticatedUser, dto: CreateHireDto): Promise<Hire> {
    // `@RequireType('STAFF')` guarantees `companyId` is set — never a body
    // field, same rule every other resource module's `create` follows. A new
    // hire always starts `PRE_BOARDING` with nothing completed and
    // `hrisSync: NOT_STARTED`, same as the FE mock's `addHire` — none of
    // those are client-settable at creation.
    const companyId = user.companyId!;

    let candidateId: string | undefined = dto.candidateId;

    if (dto.candidateId) {
      const candidate = await this.prisma.candidate.findFirst({
        where: { id: dto.candidateId, companyId },
      });
      if (!candidate) throw new BadRequestException('candidateId does not belong to this company.');
      // Onboarding someone the pipeline does not consider hired would make
      // the two screens disagree about the same person.
      if (candidate.stage !== 'Hired') {
        throw new BadRequestException('Only a candidate at the Hired stage can be onboarded.');
      }
      const existing = await this.prisma.hire.findFirst({ where: { candidateId: dto.candidateId } });
      if (existing) throw new BadRequestException('This candidate already has an onboarding record.');
    }

    if (dto.offerId) {
      const offer = await this.prisma.offer.findFirst({
        where: { id: dto.offerId, companyId },
      });
      if (!offer) throw new BadRequestException('offerId does not belong to this company.');
      if (offer.status !== 'ACCEPTED') {
        throw new BadRequestException('Only an accepted offer can be onboarded.');
      }
      const existingHire = await this.prisma.hire.findUnique({ where: { offerId: dto.offerId } });
      if (existingHire) throw new BadRequestException('This offer already has an onboarding record.');
      // The offer wins when both are given — it is the stronger link, and
      // it carries the accepted terms this onboarding is for.
      candidateId = offer.candidateId ?? candidateId;
    }

    return this.prisma.hire.create({
      data: {
        companyId,
        name: dto.name,
        role: dto.role,
        department: dto.department,
        startDate: new Date(dto.startDate),
        owner: dto.owner,
        tasksTotal: dto.tasksTotal,
        documentsRequired: dto.documentsRequired,
        offerId: dto.offerId,
        candidateId,
      },
    });
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateHireDto): Promise<Hire> {
    const hire = await this.findOne(user, id);
    return this.prisma.hire.update({
      where: { id: hire.id },
      data: {
        name: dto.name,
        role: dto.role,
        department: dto.department,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        owner: dto.owner,
        tasksTotal: dto.tasksTotal,
        documentsRequired: dto.documentsRequired,
        status: dto.status,
        tasksCompleted: dto.tasksCompleted,
        documentsReceived: dto.documentsReceived,
        hrisSync: dto.hrisSync,
      },
    });
  }

  /** `STAFF` is always forced to their own company — a client can never
   * widen its own scope by passing a different `companyId`. A
   * `PLATFORM_OPERATOR` has no company of its own, so one is required. */
  private resolveCompanyId(user: AuthenticatedUser, queryCompanyId?: string): string {
    if (user.type === 'STAFF') return user.companyId!;
    if (!queryCompanyId) {
      throw new BadRequestException('companyId query parameter is required.');
    }
    return queryCompanyId;
  }
}
