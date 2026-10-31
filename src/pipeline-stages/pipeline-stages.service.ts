import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { PipelineStageConfig } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { UpdatePipelineStageDto } from './dto/update-pipeline-stage.dto.js';

@Injectable()
export class PipelineStagesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthenticatedUser, companyIdParam?: string): Promise<PipelineStageConfig[]> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    return this.prisma.pipelineStageConfig.findMany({
      where: { companyId },
      orderBy: { order: 'asc' },
    });
  }

  /** Only `label`/`order` are ever patched — the 6 rows per company are fixed
   * at creation (seed / `AuthService.registerEmployer`), never created or
   * removed through this service. */
  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdatePipelineStageDto,
  ): Promise<PipelineStageConfig> {
    const existing = await this.prisma.pipelineStageConfig.findFirst({
      where: { id, companyId: user.companyId! },
    });
    if (!existing) throw new NotFoundException('Pipeline stage not found.');

    return this.prisma.pipelineStageConfig.update({ where: { id: existing.id }, data: dto });
  }

  private resolveCompanyId(user: AuthenticatedUser, queryCompanyId?: string): string {
    if (user.type === 'STAFF') return user.companyId!;
    if (!queryCompanyId) {
      throw new BadRequestException('companyId query parameter is required.');
    }
    return queryCompanyId;
  }
}
