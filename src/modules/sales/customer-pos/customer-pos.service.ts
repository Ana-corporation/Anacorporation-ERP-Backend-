import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { getPaginationParams } from '@/common/dto/pagination.dto';
import { NotFoundException } from '@/common/exceptions/business.exception';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { parseBigIntId, serialize } from '@/common/utils/bigint.util';
import { toPaginatedResult } from '@/common/utils/pagination.util';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import { asDate, assertRowVersion, fail } from '@/modules/purchase/orders/purchase.util';
import { CustomerPoListQueryDto, ReasonDto, SaveCustomerPoDto, VerifyCustomerPoDto } from '../dto/sales.dto';
import { QuotationsService } from '../quotations/quotations.service';
import { compareLine, compareText, ComparisonRow, priceDocument } from '../sales-pricing.util';
import { dateOnly, dateRange, optionalDate, SalesSupportService, SalesTx, today } from '../sales-support.service';
import { SALES_DOCUMENTS, SALES_ERROR } from '../sales.constants';

const include = {
  customer: { select: { customerId: true, customerCode: true, name: true } },
  currency: { select: { code: true } },
  quotation: { select: { quotationId: true, quotationNo: true, currentRevisionNo: true, enquiryId: true, enquiry: { select: { enquiryNo: true } } } },
  revision: { include: { lines: { orderBy: { lineNo: 'asc' as const } } } },
  lines: { orderBy: { lineNo: 'asc' as const }, include: { uom: { select: { code: true } } } },
  salesOrders: { orderBy: { salesOrderId: 'asc' as const }, select: { salesOrderId: true, salesOrderNo: true, status: true } },
} satisfies Prisma.CustomerPurchaseOrderInclude;

type CustomerPo = Prisma.CustomerPurchaseOrderGetPayload<{ include: typeof include }>;

@Injectable()
export class CustomerPosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SalesSupportService,
    private readonly quotations: QuotationsService,
  ) {}

  async list(companyId: string, query: CustomerPoListQueryDto) {
    const company = parseBigIntId(companyId, 'companyId');
    const { page, limit, skip } = getPaginationParams(query as never);
    const search = query.search?.trim();
    const poDate = dateRange(query.dateFrom, query.dateTo);
    const where: Prisma.CustomerPurchaseOrderWhereInput = {
      companyId: company,
      ...(query.status ? { status: query.status } : {}),
      ...(query.withoutOrder ? { status: 'VERIFIED', salesOrders: { none: { status: { not: 'CANCELLED' } } } } : {}),
      ...(query.customerId ? { customerId: BigInt(query.customerId) } : {}),
      ...(poDate ? { poDate } : {}),
      ...(search
        ? {
            OR: [
              { customerPoNo: { contains: search, mode: 'insensitive' } },
              { customer: { name: { contains: search, mode: 'insensitive' } } },
              { quotation: { quotationNo: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.customerPurchaseOrder.findMany({
        where,
        orderBy: { customerPoId: 'desc' },
        skip,
        take: limit,
        include: {
          customer: { select: { name: true } },
          currency: { select: { code: true } },
          quotation: { select: { quotationNo: true } },
          revision: { select: { revisionNo: true } },
          salesOrders: { where: { status: { not: 'CANCELLED' } }, select: { salesOrderId: true, salesOrderNo: true } },
        },
      }),
      this.prisma.customerPurchaseOrder.count({ where }),
    ]);
    const files = await this.prisma.fileAsset.groupBy({
      by: ['entityId'],
      where: {
        organizationId: companyId,
        entityType: SALES_DOCUMENTS.CUSTOMER_PO.entityType,
        entityId: { in: rows.map((row) => row.customerPoId.toString()) },
        status: 'UPLOADED',
        deletedAt: null,
      },
      _count: true,
    });
    const fileCount = new Map(files.map((file) => [file.entityId, file._count]));
    return serialize(
      toPaginatedResult(
        rows.map((row) => ({
          customerPoId: row.customerPoId,
          customerPoNo: row.customerPoNo,
          poDate: dateOnly(row.poDate),
          customerId: row.customerId,
          customerName: row.customer.name,
          quotationId: row.quotationId,
          quotationNo: row.quotation.quotationNo,
          revisionNo: row.revision.revisionNo,
          currencyCode: row.currency.code,
          taxableTotal: row.taxableTotal,
          status: row.status,
          attachmentCount: fileCount.get(row.customerPoId.toString()) ?? 0,
          salesOrderId: row.salesOrders[0]?.salesOrderId ?? null,
          salesOrderNo: row.salesOrders[0]?.salesOrderNo ?? null,
        })),
        total,
        page,
        limit,
      ),
    );
  }

  /** Revisions a customer PO can be registered against: the current issued one of each open quotation. */
  async eligibleRevisions(companyId: string, search?: string) {
    const term = search?.trim();
    const quotations = await this.prisma.salesQuotation.findMany({
      where: {
        companyId: parseBigIntId(companyId, 'companyId'),
        status: { in: ['SENT', 'ACCEPTED'] },
        customerPos: { none: { status: 'VERIFIED' } },
        ...(term
          ? {
              OR: [
                { quotationNo: { contains: term, mode: 'insensitive' as const } },
                { customer: { name: { contains: term, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: { quotationId: 'desc' },
      take: 50,
      include: { customer: { select: { name: true } }, revisions: { where: { status: { in: ['SENT', 'ACCEPTED'] } } } },
    });
    return serialize(
      quotations.flatMap((quotation) =>
        quotation.revisions
          .filter((revision) => revision.revisionNo === quotation.currentRevisionNo)
          .map((revision) => ({
            quotationId: quotation.quotationId,
            revisionId: revision.revisionId,
            quotationNo: quotation.quotationNo,
            revisionNo: revision.revisionNo,
            customerName: quotation.customer.name,
            taxableTotal: revision.taxableTotal,
            validUntil: dateOnly(revision.validUntil),
          })),
      ),
    );
  }

  async detail(companyId: string, id: string) {
    const company = parseBigIntId(companyId, 'companyId');
    const po = await this.prisma.customerPurchaseOrder.findFirst({
      where: { customerPoId: parseBigIntId(id, 'customerPoId'), companyId: company },
      include,
    });
    if (!po) throw new NotFoundException('Customer PO');
    const [names, history] = await Promise.all([
      this.support.userNames([po.createdBy, po.verifiedBy]),
      this.support.history(company, 'CUSTOMER_PO', po.customerPoId),
    ]);
    const { currency, revision, lines, ...header } = po;
    const comparison = this.compare(po);
    return serialize({
      ...header,
      poDate: dateOnly(po.poDate),
      receivedDate: dateOnly(po.receivedDate),
      currencyCode: currency.code,
      revisionNo: revision.revisionNo,
      createdByName: names.get(po.createdBy?.toString() ?? '') ?? '',
      verifiedByName: names.get(po.verifiedBy?.toString() ?? '') ?? '',
      lines: lines.map(({ uom, ...line }) => ({ ...line, uomCode: uom.code, deliveryDate: dateOnly(line.deliveryDate) })),
      comparison,
      hasDifferences: comparison.some((row) => !row.same),
      history,
    });
  }

  async create(companyId: string, dto: SaveCustomerPoDto, user: AuthenticatedUser, key?: string) {
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const { id } = await this.support.run(company, actor, 'POST customer-purchase-orders', key, dto, async (tx) => {
      const { header, lines } = await this.prepare(tx, company, dto);
      const po = await tx.customerPurchaseOrder.create({
        data: { ...header, companyId: company, createdBy: actor, lines: { create: lines } },
      });
      await this.support.record(tx, company, actor, 'CUSTOMER_PO', po.customerPoId, { action: 'CREATED', to: 'PENDING' });
      return { id: po.customerPoId.toString() };
    });
    return this.detail(companyId, id);
  }

  update(companyId: string, id: string, dto: SaveCustomerPoDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion ?? 0, user, async (tx, current, company, actor) => {
      this.assertOpen(current);
      const { header, lines } = await this.prepare(tx, company, dto, current.customerPoId);
      await tx.customerPurchaseOrderLine.deleteMany({ where: { customerPoId: current.customerPoId } });
      // Any change has to be checked again.
      await tx.customerPurchaseOrder.update({
        where: { customerPoId: current.customerPoId },
        data: { ...header, status: 'PENDING', lines: { create: lines } },
      });
      await this.support.record(tx, company, actor, 'CUSTOMER_PO', current.customerPoId, { action: 'EDITED', from: current.status, to: 'PENDING' });
    });
  }

  verify(companyId: string, id: string, dto: VerifyCustomerPoDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, current, company, actor) => {
      this.assertOpen(current);
      await this.support.lock(tx, 'sales_quotations', 'quotation_id', current.quotationId, company);
      const quotation = await tx.salesQuotation.findUniqueOrThrow({
        where: { quotationId: current.quotationId },
        include: { revisions: true },
      });
      this.assertCurrentRevision(quotation.currentRevisionNo, quotation.status, current.revision.revisionNo);
      const other = await tx.customerPurchaseOrder.findFirst({ where: { quotationId: current.quotationId, status: 'VERIFIED' } });
      if (other) fail(`Customer PO ${other.customerPoNo} is already verified against this quotation`, SALES_ERROR.QUOTATION_ORDERED, HttpStatus.CONFLICT);

      const different = this.compare(current).filter((row) => !row.same);
      if (different.length && !dto.approveDifferences) {
        fail(
          `The PO differs from the quotation: ${[...new Set(different.map((row) => row.label))].join(', ')}. Return it for clarification or approve the differences`,
          SALES_ERROR.PO_DIFFERENCES,
          HttpStatus.CONFLICT,
        );
      }
      if (different.length && !dto.note) fail('Enter a note explaining why the differences are accepted', SALES_ERROR.PO_NOTE_REQUIRED);

      await tx.customerPurchaseOrder.update({
        where: { customerPoId: current.customerPoId },
        data: {
          status: 'VERIFIED',
          verificationNotes: dto.note ?? null,
          differencesApproved: different.length > 0,
          verifiedBy: actor,
          verifiedAt: new Date(),
        },
      });
      await this.support.record(tx, company, actor, 'CUSTOMER_PO', current.customerPoId, {
        action: different.length ? 'VERIFIED_WITH_DIFFERENCES' : 'VERIFIED', from: current.status, to: 'VERIFIED', note: dto.note,
      });
      if (quotation.status !== 'ACCEPTED') {
        await this.quotations.markDecision(tx, quotation, company, actor, 'ACCEPTED', `Customer PO ${current.customerPoNo}`);
        await tx.salesQuotation.update({ where: { quotationId: quotation.quotationId }, data: { rowVersion: { increment: 1 } } });
      }
    });
  }

  /** Return to the customer for clarification, or reject. */
  returnPo(companyId: string, id: string, dto: ReasonDto, user: AuthenticatedUser, status: 'CLARIFICATION' | 'REJECTED') {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, current, company, actor) => {
      this.assertOpen(current);
      await tx.customerPurchaseOrder.update({
        where: { customerPoId: current.customerPoId },
        data: { status, verificationNotes: dto.reason, verifiedBy: actor, verifiedAt: new Date() },
      });
      await this.support.record(tx, company, actor, 'CUSTOMER_PO', current.customerPoId, { action: status, from: current.status, to: status, note: dto.reason });
    });
  }

  private async change(
    companyId: string,
    id: string,
    rowVersion: number,
    user: AuthenticatedUser,
    work: (tx: SalesTx, current: CustomerPo, company: bigint, actor: bigint) => Promise<void>,
  ) {
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const customerPoId = parseBigIntId(id, 'customerPoId');
    await this.support.run(company, actor, '', undefined, null, async (tx) => {
      await this.support.lock(tx, 'customer_purchase_orders', 'customer_po_id', customerPoId, company);
      const current = await tx.customerPurchaseOrder.findUniqueOrThrow({ where: { customerPoId }, include });
      assertRowVersion(current.rowVersion, rowVersion);
      await work(tx, current, company, actor);
      await tx.customerPurchaseOrder.update({
        where: { customerPoId },
        data: { rowVersion: { increment: 1 }, updatedBy: actor, updatedAt: new Date() },
      });
    });
    return this.detail(companyId, id);
  }

  private assertOpen(po: { status: string }) {
    if (!['PENDING', 'CLARIFICATION'].includes(po.status)) {
      fail(`A ${po.status.toLowerCase()} customer PO is read-only`, SALES_ERROR.PO_LOCKED);
    }
  }

  private assertCurrentRevision(currentNo: number, status: string, revisionNo: number) {
    if (currentNo !== revisionNo || !['SENT', 'ACCEPTED'].includes(status)) {
      fail('Choose the latest issued revision of an open quotation', SALES_ERROR.PO_REVISION_INVALID);
    }
  }

  private compare(po: CustomerPo): ComparisonRow[] {
    const { revision } = po;
    const answered = new Map(po.lines.filter((line) => line.revisionLineId).map((line) => [line.revisionLineId!.toString(), line]));
    const quoted = revision.lines.flatMap((line) => compareLine(line, answered.get(line.revisionLineId.toString()) ?? null));
    const added = po.lines.filter((line) => !line.revisionLineId).flatMap((line) => compareLine(null, line));
    const validUntil = dateOnly(revision.validUntil)!;
    const poDate = dateOnly(po.poDate)!;
    return [
      ...quoted,
      ...added,
      compareText('deliveryTerms', 'Delivery', revision.deliveryPeriod, po.deliveryTerms),
      compareText('deliveryLocation', 'Delivery location', revision.deliveryLocation, po.deliveryLocation),
      compareText('paymentTerms', 'Payment terms', revision.paymentTerms, po.paymentTerms),
      compareText('freightAmount', 'Freight amount', revision.freightAmount.toFixed(2), po.freightAmount.toFixed(2)),
      compareText('otherCharges', 'Other charges', revision.otherCharges.toFixed(2), po.otherCharges.toFixed(2)),
      { field: 'validUntil', label: 'PO within validity', lineNo: null, before: `Valid until ${validUntil}`, after: `PO dated ${poDate}`, same: poDate <= validUntil },
    ];
  }

  private async prepare(tx: SalesTx, company: bigint, dto: SaveCustomerPoDto, currentId?: bigint) {
    const revision = await tx.salesQuotationRevision.findFirst({
      where: { revisionId: BigInt(dto.revisionId), companyId: company },
      include: { quotation: true, lines: { select: { revisionLineId: true } } },
    });
    if (!revision) fail('Choose a quotation revision', SALES_ERROR.PO_REVISION_INVALID);
    const { quotation } = revision!;
    this.assertCurrentRevision(quotation.currentRevisionNo, quotation.status, revision!.revisionNo);
    if (dto.receivedDate < dto.poDate) fail('Received date cannot be before the PO date', SALES_ERROR.DATE_INVALID);
    if (dto.receivedDate > today()) fail('Received date cannot be in the future', SALES_ERROR.DATE_INVALID);

    const duplicate = await tx.customerPurchaseOrder.findFirst({
      where: {
        companyId: company,
        customerId: quotation.customerId,
        customerPoNo: { equals: dto.customerPoNo, mode: 'insensitive' },
        status: { not: 'REJECTED' },
        ...(currentId ? { customerPoId: { not: currentId } } : {}),
      },
      select: { customerPoId: true },
    });
    if (duplicate) fail(`PO number ${dto.customerPoNo} is already registered for this customer`, SALES_ERROR.PO_NUMBER_EXISTS, HttpStatus.CONFLICT);

    const links = dto.lines.flatMap((line) => (line.revisionLineId ? [line.revisionLineId] : []));
    const known = new Set(revision!.lines.map((line) => line.revisionLineId.toString()));
    if (links.some((link) => !known.has(link)) || new Set(links).size !== links.length) {
      fail('Each PO line must match a different line of the chosen revision', SALES_ERROR.PO_LINE_INVALID);
    }
    const items = await this.support.items(tx, company, dto.lines);
    const { lines, totals } = priceDocument(dto.lines, dto.freightAmount, dto.otherCharges);
    return {
      header: {
        customerPoNo: dto.customerPoNo,
        poDate: asDate(dto.poDate),
        receivedDate: asDate(dto.receivedDate),
        customerId: quotation.customerId,
        quotationId: quotation.quotationId,
        revisionId: revision!.revisionId,
        currencyId: revision!.currencyId,
        deliveryTerms: dto.deliveryTerms ?? null,
        deliveryLocation: dto.deliveryLocation ?? null,
        paymentTerms: dto.paymentTerms ?? null,
        notes: dto.notes ?? null,
        ...totals,
      },
      lines: lines.map(({ line, amounts }, index) => {
        const item = items.get(line.itemId)!;
        return {
          companyId: company,
          lineNo: index + 1,
          revisionLineId: line.revisionLineId ? BigInt(line.revisionLineId) : null,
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
          deliveryDate: optionalDate(line.deliveryDate),
          ...amounts,
        };
      }),
    };
  }
}
