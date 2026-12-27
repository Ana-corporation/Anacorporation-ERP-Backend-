import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { getPaginationParams } from '@/common/dto/pagination.dto';
import { NotFoundException } from '@/common/exceptions/business.exception';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { parseBigIntId, serialize } from '@/common/utils/bigint.util';
import { toPaginatedResult } from '@/common/utils/pagination.util';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import { asDate, assertRowVersion, fail } from '@/modules/purchase/orders/purchase.util';
import { DocumentNumberService } from '@/modules/shared/number-series/document-number.service';
import { EnquiryListQueryDto, ReasonDto, RowVersionDto, SaveEnquiryDto } from '../dto/sales.dto';
import { asDb, dateOnly, dateRange, optionalDate, SalesSupportService, SalesTx } from '../sales-support.service';
import { SALES_ERROR } from '../sales.constants';

const EDITABLE = ['NEW', 'UNDER_REVIEW'];

const detailInclude = {
  customer: { select: { customerId: true, customerCode: true, name: true } },
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: { item: { select: { itemCode: true, description: true } }, uom: { select: { code: true } } },
  },
  quotations: {
    orderBy: { quotationId: 'asc' as const },
    select: { quotationId: true, quotationNo: true, status: true, currentRevisionNo: true, draftRevisionNo: true },
  },
  salesOrders: {
    orderBy: { salesOrderId: 'asc' as const },
    select: { salesOrderId: true, salesOrderNo: true, status: true },
  },
} satisfies Prisma.CustomerEnquiryInclude;

@Injectable()
export class EnquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SalesSupportService,
    private readonly numbers: DocumentNumberService,
  ) {}

  async list(companyId: string, query: EnquiryListQueryDto) {
    const company = parseBigIntId(companyId, 'companyId');
    const { page, limit, skip } = getPaginationParams(query as never);
    const search = query.search?.trim();
    const enquiryDate = dateRange(query.dateFrom, query.dateTo);
    const where: Prisma.CustomerEnquiryWhereInput = {
      companyId: company,
      ...(query.status ? { status: query.status } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.customerId ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.salespersonUserId ? { salespersonUserId: BigInt(query.salespersonUserId) } : {}),
      ...(enquiryDate ? { enquiryDate } : {}),
      ...(search
        ? {
            OR: [
              { enquiryNo: { contains: search, mode: 'insensitive' } },
              { contactName: { contains: search, mode: 'insensitive' } },
              { customer: { name: { contains: search, mode: 'insensitive' } } },
              { lines: { some: { productName: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.customerEnquiry.findMany({
        where,
        orderBy: [{ enquiryDate: 'desc' }, { enquiryId: 'desc' }],
        skip,
        take: limit,
        include: {
          customer: { select: { name: true } },
          lines: { orderBy: { lineNo: 'asc' }, select: { productName: true, quantity: true } },
        },
      }),
      this.prisma.customerEnquiry.count({ where }),
    ]);
    const names = await this.support.userNames(rows.map((row) => row.salespersonUserId));
    return serialize(
      toPaginatedResult(
        rows.map((row) => ({
          enquiryId: row.enquiryId,
          enquiryNo: row.enquiryNo,
          enquiryDate: dateOnly(row.enquiryDate),
          customerId: row.customerId,
          customerName: row.customer?.name ?? '',
          contactName: row.contactName,
          productName: row.lines[0]?.productName ?? '',
          lineCount: row.lines.length,
          quantity: row.lines[0]?.quantity ?? null,
          source: row.source,
          priority: row.priority,
          status: row.status,
          ownerName: names.get(row.salespersonUserId.toString()) ?? '',
          updatedAt: row.updatedAt ?? row.createdAt,
          rowVersion: row.rowVersion,
        })),
        total,
        page,
        limit,
      ),
    );
  }

  nextNumber(companyId: string) {
    return this.numbers.previewNext(parseBigIntId(companyId, 'companyId'), 'SALES_ENQUIRY').then((number) => ({ number }));
  }

  async detail(companyId: string, id: string) {
    const company = parseBigIntId(companyId, 'companyId');
    const enquiry = await this.prisma.customerEnquiry.findFirst({
      where: { enquiryId: parseBigIntId(id, 'enquiryId'), companyId: company },
      include: detailInclude,
    });
    if (!enquiry) throw new NotFoundException('Enquiry');
    const [names, history] = await Promise.all([
      this.support.userNames([enquiry.salespersonUserId, enquiry.createdBy, enquiry.updatedBy]),
      this.support.history(company, 'ENQUIRY', enquiry.enquiryId),
    ]);
    const nameOf = (userId: bigint | null) => (userId ? names.get(userId.toString()) ?? '' : '');
    return serialize({
      ...enquiry,
      enquiryDate: dateOnly(enquiry.enquiryDate),
      salespersonName: nameOf(enquiry.salespersonUserId),
      createdByName: nameOf(enquiry.createdBy),
      updatedByName: nameOf(enquiry.updatedBy),
      lines: enquiry.lines.map(({ item, uom, ...line }) => ({
        ...line,
        itemCode: item?.itemCode ?? null,
        uomCode: uom?.code ?? null,
        targetDeliveryDate: dateOnly(line.targetDeliveryDate),
      })),
      history,
    });
  }

  async create(companyId: string, dto: SaveEnquiryDto, user: AuthenticatedUser, key?: string) {
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const { id } = await this.support.run(company, actor, 'POST customer-enquiries', key, dto, async (tx) => {
      const { header, lines } = await this.prepare(tx, company, dto, user);
      const status = dto.submit ? 'UNDER_REVIEW' : 'NEW';
      const enquiry = await tx.customerEnquiry.create({
        data: {
          ...header,
          companyId: company,
          enquiryNo: await this.numbers.reserve(asDb(tx), company, 'SALES_ENQUIRY', asDate(dto.enquiryDate)),
          status,
          createdBy: actor,
          lines: { create: lines },
        },
      });
      await this.support.record(tx, company, actor, 'ENQUIRY', enquiry.enquiryId, { action: 'CREATED', to: status });
      return { id: enquiry.enquiryId.toString() };
    });
    return this.detail(companyId, id);
  }

  async update(companyId: string, id: string, dto: SaveEnquiryDto, user: AuthenticatedUser) {
    await this.change(companyId, id, dto.rowVersion ?? 0, user, async (tx, current, company, actor) => {
      if (!EDITABLE.includes(current.status)) fail('Only a new or under-review enquiry can be edited', SALES_ERROR.ENQUIRY_LOCKED);
      // An enquiry under review must stay complete.
      const complete = dto.submit || current.status === 'UNDER_REVIEW';
      const { header, lines } = await this.prepare(tx, company, { ...dto, submit: complete }, user);
      const status = complete ? 'UNDER_REVIEW' : current.status;
      await tx.customerEnquiryLine.deleteMany({ where: { enquiryId: current.enquiryId } });
      await tx.customerEnquiry.update({
        where: { enquiryId: current.enquiryId },
        data: { ...header, status, lines: { create: lines } },
      });
      await this.support.record(tx, company, actor, 'ENQUIRY', current.enquiryId, {
        action: status === current.status ? 'EDITED' : 'SUBMITTED',
        from: current.status,
        to: status,
      });
    });
    return this.detail(companyId, id);
  }

  async submit(companyId: string, id: string, dto: RowVersionDto, user: AuthenticatedUser) {
    await this.change(companyId, id, dto.rowVersion, user, async (tx, current, company, actor) => {
      if (current.status !== 'NEW') fail('This enquiry has already been submitted', SALES_ERROR.ENQUIRY_LOCKED);
      if (!current.customerId) fail('Choose a customer before submitting', SALES_ERROR.CUSTOMER_REQUIRED);
      if (!(await tx.customerEnquiryLine.count({ where: { enquiryId: current.enquiryId } }))) {
        fail('Add at least one requirement line before submitting', SALES_ERROR.LINES_REQUIRED);
      }
      await tx.customerEnquiry.update({ where: { enquiryId: current.enquiryId }, data: { status: 'UNDER_REVIEW' } });
      await this.support.record(tx, company, actor, 'ENQUIRY', current.enquiryId, { action: 'SUBMITTED', from: 'NEW', to: 'UNDER_REVIEW' });
    });
    return this.detail(companyId, id);
  }

  close(companyId: string, id: string, dto: ReasonDto, user: AuthenticatedUser, status: 'CLOSED_LOST' | 'CANCELLED') {
    const from = status === 'CLOSED_LOST' ? ['UNDER_REVIEW', 'QUOTED'] : ['NEW', 'UNDER_REVIEW', 'QUOTED'];
    return this.change(companyId, id, dto.rowVersion, user, async (tx, current, company, actor) => {
      if (!from.includes(current.status)) {
        fail(`This enquiry cannot be ${status === 'CANCELLED' ? 'cancelled' : 'closed as lost'} now`, SALES_ERROR.ENQUIRY_LOCKED);
      }
      await tx.customerEnquiry.update({ where: { enquiryId: current.enquiryId }, data: { status, closeReason: dto.reason } });
      await this.support.record(tx, company, actor, 'ENQUIRY', current.enquiryId, { action: status, from: current.status, to: status, note: dto.reason });
    }).then(() => this.detail(companyId, id));
  }

  private async change(
    companyId: string,
    id: string,
    rowVersion: number,
    user: AuthenticatedUser,
    work: (tx: SalesTx, current: Prisma.CustomerEnquiryGetPayload<object>, company: bigint, actor: bigint) => Promise<void>,
  ) {
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const enquiryId = parseBigIntId(id, 'enquiryId');
    await this.support.run(company, actor, '', undefined, null, async (tx) => {
      await this.support.lock(tx, 'customer_enquiries', 'enquiry_id', enquiryId, company);
      const current = await tx.customerEnquiry.findUniqueOrThrow({ where: { enquiryId } });
      assertRowVersion(current.rowVersion, rowVersion);
      await work(tx, current, company, actor);
      await tx.customerEnquiry.update({
        where: { enquiryId },
        data: { rowVersion: { increment: 1 }, updatedBy: actor, updatedAt: new Date() },
      });
    });
  }

  private async prepare(tx: SalesTx, company: bigint, dto: SaveEnquiryDto, user: AuthenticatedUser) {
    if (dto.submit && !dto.customerId) fail('Choose a customer before submitting', SALES_ERROR.CUSTOMER_REQUIRED);
    if (dto.submit && !dto.lines.length) fail('Add at least one requirement line before submitting', SALES_ERROR.LINES_REQUIRED);
    if (dto.lines.some((line) => line.targetDeliveryDate && line.targetDeliveryDate < dto.enquiryDate)) {
      fail('Target delivery date cannot be before the enquiry date', SALES_ERROR.DATE_INVALID);
    }
    const customer = dto.customerId ? await this.support.customer(tx, company, dto.customerId) : null;
    const items = await this.support.items(tx, company, dto.lines);
    return {
      header: {
        enquiryDate: asDate(dto.enquiryDate),
        source: dto.source,
        priority: dto.priority,
        customerId: customer?.customerId ?? null,
        contactName: dto.contactName ?? null,
        contactEmail: dto.contactEmail ?? null,
        contactPhone: dto.contactPhone ?? null,
        deliveryLocation: dto.deliveryLocation ?? null,
        salespersonUserId: await this.support.salesperson(tx, company, dto.salespersonUserId, customer?.salespersonUserId, user),
        customerNotes: dto.customerNotes ?? null,
        internalNotes: dto.internalNotes ?? null,
      },
      lines: dto.lines.map((line, index) => {
        const item = line.itemId ? items.get(line.itemId) : undefined;
        return {
          companyId: company,
          lineNo: index + 1,
          itemId: item?.itemId ?? null,
          productName: item?.description ?? line.productName!,
          specification: line.specification ?? null,
          quantity: line.quantity,
          uomId: line.uomId ? BigInt(line.uomId) : item?.inventoryUomId ?? null,
          targetDeliveryDate: optionalDate(line.targetDeliveryDate),
          customerReference: line.customerReference ?? null,
        };
      }),
    };
  }
}
