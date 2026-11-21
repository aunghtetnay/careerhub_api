import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Offer } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { offerTimestamps } from './offer-lifecycle.js';
import type { CreateOfferDto } from './dto/create-offer.dto.js';
import type { QueryOffersDto } from './dto/query-offers.dto.js';
import type { UpdateOfferDto } from './dto/update-offer.dto.js';

/** How long a candidate gets to answer, when nobody says otherwise. Long
 * enough to think and talk it over, short enough that a role is not held
 * open indefinitely. */
const DEFAULT_RESPONSE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class OffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The portal login behind an offer, or null for one against an HR-added
   * candidate who never had an account. */
  private async recipientOf(candidateId: string | null): Promise<string | null> {
    if (!candidateId) return null;
    const candidate = await this.prisma.candidate.findUnique({
      where: { id: candidateId },
      select: { userId: true },
    });
    return candidate?.userId ?? null;
  }

  async list(user: AuthenticatedUser, query: QueryOffersDto): Promise<Offer[]> {
    const companyId = this.resolveCompanyId(user, query.companyId);
    return this.prisma.offer.findMany({
      where: { companyId, ...(query.status ? { status: query.status } : {}) },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async findOne(user: AuthenticatedUser, id: string, companyIdParam?: string): Promise<Offer> {
    const companyId = this.resolveCompanyId(user, companyIdParam);
    const offer = await this.prisma.offer.findFirst({ where: { id, companyId } });
    if (!offer) throw new NotFoundException('Offer not found.');
    return offer;
  }

  async create(user: AuthenticatedUser, dto: CreateOfferDto): Promise<Offer> {
    // `@RequireType('STAFF')` guarantees `companyId` is set — never a body
    // field, same rule every other resource module's `create` follows. A new
    // offer always starts `DRAFT` with no approvals in yet, same as the FE
    // mock's `addOffer` — neither is client-settable at creation.
    const companyId = user.companyId!;

    // Inherited from the job the candidate applied to, because the amount
    // and the currency are entered as one thought and only one of them was
    // being carried. Jobs default to MMK and `Offer.currency` defaulted to
    // USD, so an employer offering 2,000,000 kyat sent an offer the
    // candidate read as two million dollars. An explicit `dto.currency`
    // still wins; USD remains the fallback only when there is no job to
    // ask.
    let currency: string | undefined = dto.currency;
    if (dto.candidateId) {
      const candidate = await this.prisma.candidate.findFirst({
        where: { id: dto.candidateId, companyId },
        include: { job: { select: { salaryCurrency: true } } },
      });
      if (!candidate) throw new BadRequestException('candidateId does not belong to this company.');
      currency ??= candidate.job?.salaryCurrency;
    }

    return this.prisma.offer.create({
      data: {
        companyId,
        candidateName: dto.candidateName,
        role: dto.role,
        department: dto.department,
        baseSalary: dto.baseSalary,
        currency,
        equity: dto.equity,
        startDate: new Date(dto.startDate),
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        approvers: dto.approvers,
        owner: dto.owner,
        candidateId: dto.candidateId,
      },
    });
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateOfferDto): Promise<Offer> {
    const offer = await this.findOne(user, id);
    const becomingSent = dto.status === 'SENT' && offer.status !== 'SENT';

    const updated = await this.prisma.offer.update({
      where: { id: offer.id },
      data: {
        candidateName: dto.candidateName,
        role: dto.role,
        department: dto.department,
        baseSalary: dto.baseSalary,
        equity: dto.equity,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        approvers: dto.approvers,
        owner: dto.owner,
        status: dto.status,
        approvalsReceived: dto.approvalsReceived,
        ...(dto.expiresAt === undefined
          ? {}
          : { expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null, reminderSentAt: null }),
        // The clock starts when the candidate can see it, not when it was
        // drafted. Defaulted rather than required so sending stays one
        // click — a deadline nobody sets is better than no deadline, and
        // it is editable afterwards.
        ...(becomingSent && !offer.expiresAt && !dto.expiresAt
          ? { expiresAt: new Date(Date.now() + DEFAULT_RESPONSE_DAYS * DAY_MS) }
          : {}),
        // When it went out and when it was settled. `status` carries no
        // date and `updatedAt` moves on any edit, so without these two
        // "offers sent this quarter" is not a question the data can answer.
        ...(dto.status ? offerTimestamps(dto.status, offer.status, offer) : {}),
      },
    });

    // Only the two transitions the candidate sees. `DRAFT` and
    // `PENDING_APPROVAL` are internal, and `ACCEPTED`/`DECLINED` are the
    // candidate's own action — telling them what they just did is noise.
    if (updated.status !== offer.status) {
      if (updated.status === 'SENT') {
        const by = updated.expiresAt
          ? ` Please respond by ${updated.expiresAt.toISOString().slice(0, 10)}.`
          : '';
        await this.notifications.notify({
          userId: await this.recipientOf(updated.candidateId),
          companyId: updated.companyId,
          kind: 'OFFER_EXTENDED',
          title: `You have an offer for ${updated.role}`,
          body: `${updated.role}: an offer is waiting for you, starting ${updated.startDate.toISOString().slice(0, 10)}.${by} Open your portal to accept or decline it.`,
          link: '/portal/offers',
        });
      } else if (updated.status === 'WITHDRAWN') {
        await this.notifications.notify({
          userId: await this.recipientOf(updated.candidateId),
          companyId: updated.companyId,
          kind: 'OFFER_WITHDRAWN',
          title: `Your ${updated.role} offer was withdrawn`,
          body: `${updated.role}: this offer is no longer available. Reach out to your recruiter if you have questions.`,
          link: '/portal/offers',
        });
      }
    }

    return updated;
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
