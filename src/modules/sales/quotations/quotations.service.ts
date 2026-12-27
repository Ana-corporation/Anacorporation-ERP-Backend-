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
import {
  CalculateDto,
  CompareQueryDto,
  CreateQuotationDto,
  CreateRevisionDto,
  NoteDto,
  QuotationListQueryDto,
  ReasonDto,
  RowVersionDto,
  UpdateQuotationDto,
} from '../dto/sales.dto';
import { compareLine, compareText, priceDocument } from '../sales-pricing.util';
import { asDb, dateOnly, dateRange, SalesSupportService, SalesTx, today } from '../sales-support.service';
import { SALES_ERROR } from '../sales.constants';

const revisionInclude = {
  currency: { select: { code: true, symbol: true } },
  lines: { orderBy: { lineNo: 'asc' as const }, include: { uom: { select: { code: true } } } },
} satisfies Prisma.SalesQuotationRevisionInclude;

type Offer = Pick<
  CreateQuotationDto,
  | 'quotationDate' | 'validUntil' | 'currencyId' | 'deliveryPeriod' | 'deliveryLocation' | 'paymentTerms' | 'warranty'
  | 'installation' | 'freightTerms' | 'otherTerms' | 'internalNotes' | 'freightAmount' | 'otherCharges' | 'lines'
>;
type Quotation = Prisma.SalesQuotationGetPayload<{ include: { revisions: true } }>;

@Injectable()
export class QuotationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SalesSupportService,
    private readonly numbers: DocumentNumberService,
  ) {}

  async list(companyId: string, query: QuotationListQueryDto) {
    const company = parseBigIntId(companyId, 'companyId');
    const { page, limit, skip } = getPaginationParams(query as never);
    const search = query.search?.trim();
    const quotationDate = dateRange(query.dateFrom, query.dateTo);
    const where: Prisma.SalesQuotationWhereInput = {
      companyId: company,
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerId ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.enquiryId ? { enquiryId: BigInt(query.enquiryId) } : {}),
      ...(query.salespersonUserId ? { salespersonUserId: BigInt(query.salespersonUserId) } : {}),
      ...(quotationDate ? { revisions: { some: { quotationDate } } } : {}),
      ...(search
        ? {
            OR: [
              { quotationNo: { contains: search, mode: 'insensitive' } },
              { customer: { name: { contains: search, mode: 'insensitive' } } },
              { enquiry: { enquiryNo: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.salesQuotation.findMany({
        where,
        orderBy: { quotationId: 'desc' },
        skip,
        take: limit,
        include: {
          customer: { select: { name: true } },
          enquiry: { select: { enquiryNo: true } },
          revisions: { include: { currency: { select: { code: true } } } },
        },
      }),
      this.prisma.salesQuotation.count({ where }),
    ]);
    const names = await this.support.userNames(rows.map((row) => row.salespersonUserId));
    return serialize(
      toPaginatedResult(
        rows.map((row) => {
          const shown = row.revisions.find((revision) => revision.revisionNo === row.currentRevisionNo)!;
          return {
            quotationId: row.quotationId,
            quotationNo: row.quotationNo,
            revisionId: shown.revisionId,
            revisionNo: shown.revisionNo,
            draftRevisionNo: row.draftRevisionNo,
            quotationDate: dateOnly(shown.quotationDate),
            validUntil: dateOnly(shown.validUntil),
            customerId: row.customerId,
            customerName: row.customer.name,
            enquiryId: row.enquiryId,
            enquiryNo: row.enquiry?.enquiryNo ?? null,
            currencyCode: shown.currency.code,
            taxableTotal: shown.taxableTotal,
            grandTotal: shown.grandTotal,
            status: row.status,
            ownerName: names.get(row.salespersonUserId.toString()) ?? '',
            rowVersion: row.rowVersion,
          };
        }),
        total,
        page,
        limit,
      ),
    );
  }

  nextNumber(companyId: string) {
    return this.numbers.previewNext(parseBigIntId(companyId, 'companyId'), 'SALES_QUOTATION').then((number) => ({ number }));
  }

  /** Preview only. Saving calculates again. */
  calculate(dto: CalculateDto) {
    const { lines, totals } = priceDocument(dto.lines, dto.freightAmount, dto.otherCharges);
    return serialize({ lines: lines.map((row) => row.amounts), totals });
  }

  async detail(companyId: string, id: string) {
    const company = parseBigIntId(companyId, 'companyId');
    const quotation = await this.prisma.salesQuotation.findFirst({
      where: { quotationId: parseBigIntId(id, 'quotationId'), companyId: company },
      include: {
        customer: {
          include: {
            addresses: { where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { customerAddressId: 'asc' }] },
            taxIdentifiers: { where: { isActive: true }, orderBy: { isPrimary: 'desc' } },
          },
        },
        enquiry: { select: { enquiryId: true, enquiryNo: true, status: true } },
        revisions: { orderBy: { revisionNo: 'asc' }, include: revisionInclude },
        customerPos: { orderBy: { customerPoId: 'asc' }, select: { customerPoId: true, customerPoNo: true, status: true } },
        salesOrders: { orderBy: { salesOrderId: 'asc' }, select: { salesOrderId: true, salesOrderNo: true, status: true } },
      },
    });
    if (!quotation) throw new NotFoundException('Quotation');
    const [names, history, companyRow] = await Promise.all([
      this.support.userNames([
        quotation.salespersonUserId,
        ...quotation.revisions.flatMap((revision) => [revision.createdBy, revision.sentBy, revision.decidedBy]),
      ]),
      this.support.history(company, 'QUOTATION', quotation.quotationId),
      this.prisma.company.findUniqueOrThrow({ where: { companyId: company } }),
    ]);
    const nameOf = (userId: bigint | null) => (userId ? names.get(userId.toString()) ?? '' : '');
    const { customer, revisions, ...header } = quotation;
    return serialize({
      ...header,
      salespersonName: nameOf(quotation.salespersonUserId),
      customer: {
        customerId: customer.customerId,
        customerCode: customer.customerCode,
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        addresses: customer.addresses,
        taxIdentifiers: customer.taxIdentifiers,
      },
      company: {
        name: companyRow.name,
        addressLine1: companyRow.addressLine1,
        city: companyRow.city,
        state: companyRow.state,
        taxNumber: companyRow.taxNumber,
      },
      revisions: revisions.map(({ currency, ...revision }) => ({
        ...revision,
        quotationDate: dateOnly(revision.quotationDate),
        validUntil: dateOnly(revision.validUntil),
        currencyCode: currency.code,
        createdByName: nameOf(revision.createdBy),
        sentByName: nameOf(revision.sentBy),
        decidedByName: nameOf(revision.decidedBy),
        lines: revision.lines.map(({ uom, ...line }) => ({ ...line, uomCode: uom.code })),
      })),
      history,
    });
  }

  async compare(companyId: string, id: string, query: CompareQueryDto) {
    const revisions = await this.prisma.salesQuotationRevision.findMany({
      where: {
        quotationId: parseBigIntId(id, 'quotationId'),
        companyId: parseBigIntId(companyId, 'companyId'),
        revisionNo: { in: [query.from, query.to] },
      },
      include: revisionInclude,
    });
    const before = revisions.find((revision) => revision.revisionNo === query.from);
    const after = revisions.find((revision) => revision.revisionNo === query.to);
    if (!before || !after) throw new NotFoundException('Revision');
    const count = Math.max(before.lines.length, after.lines.length);
    const rows = Array.from({ length: count }, (_, index) => compareLine(before.lines[index] ?? null, after.lines[index] ?? null)).flat();
    const pairs: [string, string, string | null, string | null][] = [
      ['currency', 'Currency', before.currency.code, after.currency.code],
      ['validUntil', 'Valid until', dateOnly(before.validUntil), dateOnly(after.validUntil)],
      ['deliveryPeriod', 'Delivery', before.deliveryPeriod, after.deliveryPeriod],
      ['deliveryLocation', 'Delivery location', before.deliveryLocation, after.deliveryLocation],
      ['paymentTerms', 'Payment terms', before.paymentTerms, after.paymentTerms],
      ['warranty', 'Warranty', before.warranty, after.warranty],
      ['installation', 'Installation', before.installation, after.installation],
      ['freightTerms', 'Freight / insurance', before.freightTerms, after.freightTerms],
      ['otherTerms', 'Other terms', before.otherTerms, after.otherTerms],
      ['freightAmount', 'Freight amount', before.freightAmount.toFixed(2), after.freightAmount.toFixed(2)],
      ['otherCharges', 'Other charges', before.otherCharges.toFixed(2), after.otherCharges.toFixed(2)],
      ['taxableTotal', 'Total before tax', before.taxableTotal.toFixed(2), after.taxableTotal.toFixed(2)],
      ['grandTotal', 'Grand total', before.grandTotal.toFixed(2), after.grandTotal.toFixed(2)],
    ];
    return { from: query.from, to: query.to, rows: [...rows, ...pairs.map((pair) => compareText(...pair))] };
  }

  async create(companyId: string, dto: CreateQuotationDto, user: AuthenticatedUser, key?: string) {
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const { id } = await this.support.run(company, actor, 'POST sales-quotations', key, dto, async (tx) => {
      const enquiry = dto.enquiryId ? await this.quotableEnquiry(tx, company, BigInt(dto.enquiryId), dto.customerId) : null;
      const customerId = enquiry?.customerId ?? dto.customerId;
      if (!customerId) fail('Choose a customer', SALES_ERROR.CUSTOMER_REQUIRED);
      const customer = await this.support.customer(tx, company, customerId!);
      const quotation = await tx.salesQuotation.create({
        data: {
          companyId: company,
          quotationNo: await this.numbers.reserve(asDb(tx), company, 'SALES_QUOTATION', asDate(dto.quotationDate)),
          customerId: customer.customerId,
          enquiryId: enquiry?.enquiryId ?? null,
          contactName: dto.contactName ?? enquiry?.contactName ?? null,
          salespersonUserId: await this.support.salesperson(
            tx, company, dto.salespersonUserId, enquiry?.salespersonUserId ?? customer.salespersonUserId, user,
          ),
          draftRevisionNo: 0,
          createdBy: actor,
          revisions: { create: { ...(await this.offer(tx, company, dto)), companyId: company, revisionNo: 0, createdBy: actor } },
        },
      });
      await this.support.record(tx, company, actor, 'QUOTATION', quotation.quotationId, { action: 'CREATED', revisionNo: 0, to: 'DRAFT' });
      return { id: quotation.quotationId.toString() };
    });
    return this.detail(companyId, id);
  }

  async update(companyId: string, id: string, dto: UpdateQuotationDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, current, company, actor) => {
      const draft = this.draftOf(current);
      if (draft.revisionNo > 0 && !(dto.revisionReason ?? draft.revisionReason)) {
        fail('Enter the reason for this revision', SALES_ERROR.REVISION_REASON_REQUIRED);
      }
      await tx.salesQuotationRevisionLine.deleteMany({ where: { revisionId: draft.revisionId } });
      await tx.salesQuotationRevision.update({
        where: { revisionId: draft.revisionId },
        data: {
          ...(await this.offer(tx, company, dto)),
          ...(draft.revisionNo > 0
            ? { revisionReason: dto.revisionReason ?? draft.revisionReason, revisionNote: dto.revisionNote ?? null }
            : {}),
          updatedBy: actor,
          updatedAt: new Date(),
        },
      });
      await tx.salesQuotation.update({
        where: { quotationId: current.quotationId },
        data: {
          contactName: dto.contactName ?? null,
          salespersonUserId: await this.support.salesperson(tx, company, dto.salespersonUserId, current.salespersonUserId, user),
        },
      });
      await this.support.record(tx, company, actor, 'QUOTATION', current.quotationId, { action: 'EDITED', revisionNo: draft.revisionNo, from: 'DRAFT', to: 'DRAFT' });
    });
  }

  /** The issued offer stays untouched and valid until the new revision is sent. */
  async createRevision(companyId: string, id: string, dto: CreateRevisionDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, current, company, actor) => {
      if (current.draftRevisionNo !== null) {
        fail(`Rev ${current.draftRevisionNo} is still a draft. Edit or send it first`, SALES_ERROR.REVISION_DRAFT_EXISTS);
      }
      await this.assertNotOrdered(tx, current.quotationId);
      const revisionNo = Math.max(...current.revisions.map((revision) => revision.revisionNo)) + 1;
      await tx.salesQuotationRevision.create({
        data: {
          ...(await this.offer(tx, company, dto)),
          companyId: company,
          quotationId: current.quotationId,
          revisionNo,
          revisionReason: dto.revisionReason,
          revisionNote: dto.revisionNote ?? null,
          createdBy: actor,
        },
      });
      await tx.salesQuotation.update({ where: { quotationId: current.quotationId }, data: { draftRevisionNo: revisionNo } });
      await this.support.record(tx, company, actor, 'QUOTATION', current.quotationId, {
        action: 'REVISION_CREATED', revisionNo, to: 'DRAFT', note: [dto.revisionReason, dto.revisionNote].filter(Boolean).join(': '),
      });
    });
  }

  async send(companyId: string, id: string, dto: RowVersionDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, current, company, actor) => {
      const draft = this.draftOf(current);
      if (dateOnly(draft.validUntil)! < today()) fail('Valid until is in the past. Extend it before sending', SALES_ERROR.QUOTATION_EXPIRED);
      await this.assertNotOrdered(tx, current.quotationId);
      await tx.salesQuotationRevision.updateMany({
        where: { quotationId: current.quotationId, revisionNo: { lt: draft.revisionNo }, status: { in: ['SENT', 'ACCEPTED'] } },
        data: { status: 'SUPERSEDED' },
      });
      await tx.salesQuotationRevision.update({
        where: { revisionId: draft.revisionId },
        data: { status: 'SENT', sentBy: actor, sentAt: new Date() },
      });
      await tx.salesQuotation.update({
        where: { quotationId: current.quotationId },
        data: { status: 'SENT', currentRevisionNo: draft.revisionNo, draftRevisionNo: null },
      });
      await this.support.record(tx, company, actor, 'QUOTATION', current.quotationId, { action: 'SENT', revisionNo: draft.revisionNo, from: 'DRAFT', to: 'SENT' });
      if (current.enquiryId) {
        const quoted = await tx.customerEnquiry.updateMany({
          where: { enquiryId: current.enquiryId, status: 'UNDER_REVIEW' },
          data: { status: 'QUOTED', rowVersion: { increment: 1 }, updatedBy: actor, updatedAt: new Date() },
        });
        if (quoted.count) {
          await this.support.record(tx, company, actor, 'ENQUIRY', current.enquiryId, {
            action: 'QUOTED', from: 'UNDER_REVIEW', to: 'QUOTED', note: `${current.quotationNo} Rev ${draft.revisionNo} sent`,
          });
        }
      }
    });
  }

  accept(companyId: string, id: string, dto: NoteDto, user: AuthenticatedUser) {
    return this.decide(companyId, id, dto.rowVersion, 'ACCEPTED', dto.note, user);
  }

  reject(companyId: string, id: string, dto: ReasonDto, user: AuthenticatedUser) {
    return this.decide(companyId, id, dto.rowVersion, 'REJECTED', dto.reason, user);
  }

  /** Also used when a customer PO is verified against the revision. */
  async markDecision(tx: SalesTx, quotation: Quotation, company: bigint, actor: bigint, status: 'ACCEPTED' | 'REJECTED', note?: string) {
    const revision = quotation.revisions.find((row) => row.revisionNo === quotation.currentRevisionNo)!;
    await tx.salesQuotationRevision.update({
      where: { revisionId: revision.revisionId },
      data: { status, decidedBy: actor, decidedAt: new Date(), decisionNote: note?.slice(0, 1000) ?? null },
    });
    await tx.salesQuotation.update({ where: { quotationId: quotation.quotationId }, data: { status } });
    await this.support.record(tx, company, actor, 'QUOTATION', quotation.quotationId, {
      action: status, revisionNo: revision.revisionNo, from: quotation.status, to: status, note,
    });
  }

  private decide(companyId: string, id: string, rowVersion: number, status: 'ACCEPTED' | 'REJECTED', note: string | undefined, user: AuthenticatedUser) {
    return this.change(companyId, id, rowVersion, user, async (tx, current, company, actor) => {
      if (current.status !== 'SENT') fail('Only a sent quotation can be accepted or rejected', SALES_ERROR.QUOTATION_STATUS);
      if (status === 'REJECTED') await this.assertNotOrdered(tx, current.quotationId);
      await this.markDecision(tx, current, company, actor, status, note);
    });
  }

  private async change(
    companyId: string,
    id: string,
    rowVersion: number,
    user: AuthenticatedUser,
    work: (tx: SalesTx, current: Quotation, company: bigint, actor: bigint) => Promise<void>,
  ) {
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const quotationId = parseBigIntId(id, 'quotationId');
    await this.support.run(company, actor, '', undefined, null, async (tx) => {
      await this.support.lock(tx, 'sales_quotations', 'quotation_id', quotationId, company);
      const current = await tx.salesQuotation.findUniqueOrThrow({ where: { quotationId }, include: { revisions: true } });
      assertRowVersion(current.rowVersion, rowVersion);
      await work(tx, current, company, actor);
      await tx.salesQuotation.update({
        where: { quotationId },
        data: { rowVersion: { increment: 1 }, updatedBy: actor, updatedAt: new Date() },
      });
    });
    return this.detail(companyId, id);
  }

  private draftOf(quotation: Quotation) {
    const draft = quotation.revisions.find((row) => row.revisionNo === quotation.draftRevisionNo && row.status === 'DRAFT');
    if (!draft) fail('This revision has been issued and is read-only. Create a new revision instead', SALES_ERROR.REVISION_READ_ONLY);
    return draft!;
  }

  private async assertNotOrdered(tx: SalesTx, quotationId: bigint) {
    const po = await tx.customerPurchaseOrder.findFirst({ where: { quotationId, status: 'VERIFIED' }, select: { customerPoNo: true } });
    if (po) fail(`Customer PO ${po.customerPoNo} is already verified against this quotation`, SALES_ERROR.QUOTATION_ORDERED);
  }

  private async quotableEnquiry(tx: SalesTx, company: bigint, enquiryId: bigint, customerId?: string) {
    const enquiry = await tx.customerEnquiry.findFirst({ where: { enquiryId, companyId: company } });
    if (!enquiry) throw new NotFoundException('Enquiry');
    if (!['UNDER_REVIEW', 'QUOTED'].includes(enquiry.status)) {
      fail('Submit the enquiry for review before quoting. Closed enquiries cannot be quoted', SALES_ERROR.ENQUIRY_NOT_QUOTABLE);
    }
    if (customerId && enquiry.customerId?.toString() !== customerId) {
      fail('The customer must be the one on the enquiry', SALES_ERROR.CUSTOMER_INVALID);
    }
    return enquiry;
  }

  private async offer(tx: SalesTx, company: bigint, dto: Offer) {
    const items = await this.support.items(tx, company, dto.lines);
    const { lines, totals } = priceDocument(dto.lines, dto.freightAmount, dto.otherCharges);
    return {
      quotationDate: asDate(dto.quotationDate),
      validUntil: asDate(dto.validUntil),
      currencyId: await this.support.currency(tx, dto.currencyId),
      deliveryPeriod: dto.deliveryPeriod ?? null,
      deliveryLocation: dto.deliveryLocation ?? null,
      paymentTerms: dto.paymentTerms ?? null,
      warranty: dto.warranty ?? null,
      installation: dto.installation ?? null,
      freightTerms: dto.freightTerms ?? null,
      otherTerms: dto.otherTerms ?? null,
      internalNotes: dto.internalNotes ?? null,
      ...totals,
      lines: {
        create: lines.map(({ line, amounts }, index) => {
          const item = items.get(line.itemId)!;
          return {
            companyId: company,
            lineNo: index + 1,
            itemId: item.itemId,
            itemCode: item.itemCode,
            itemName: item.description,
            specification: line.specification ?? null,
            quantity: line.quantity,
            uomId: BigInt(line.uomId),
            unitPrice: line.unitPrice,
            discountType: line.discountType,
            discountValue: line.discountValue,
            taxPct: line.taxPct,
            ...amounts,
          };
        }),
      },
    };
  }
}
