import { Injectable, NotFoundException } from '@nestjs/common';
import type { DemoRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDemoRequestDto } from './dto/create-demo-request.dto.js';
import type { UpdateDemoRequestDto } from './dto/update-demo-request.dto.js';

@Injectable()
export class DemoRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  // Public — anyone on `/employers` can submit this, no session. Always
  // starts `NEW`, same "not client-settable at creation" rule every other
  // module's `create` follows for its own initial-state field.
  create(dto: CreateDemoRequestDto): Promise<DemoRequest> {
    return this.prisma.demoRequest.create({
      data: {
        name: dto.name,
        email: dto.email,
        company: dto.company,
        teamSize: dto.teamSize,
        hiringFor: dto.hiringFor,
      },
    });
  }

  // Not company-scoped — there usually isn't a `Company` yet, which is the
  // whole point of the form — so this has no `resolveCompanyId`-style split;
  // the controller's `@RequireType('PLATFORM_OPERATOR')` is the only scoping
  // this needs.
  list(): Promise<DemoRequest[]> {
    return this.prisma.demoRequest.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async update(id: string, dto: UpdateDemoRequestDto): Promise<DemoRequest> {
    const existing = await this.prisma.demoRequest.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Demo request not found.');
    return this.prisma.demoRequest.update({ where: { id }, data: { status: dto.status } });
  }
}
