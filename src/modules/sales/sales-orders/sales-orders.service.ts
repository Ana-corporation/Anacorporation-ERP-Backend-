import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { getPaginationParams } from '@/common/dto/pagination.dto';
import { ForbiddenException, NotFoundException } from '@/common/exceptions/business.exception';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { parseBigIntId, serialize } from '@/common/utils/bigint.util';
import { toPaginatedResult } from '@/common/utils/pagination.util';
import { checkPermissionCode } from '@/common/utils/permission-check.util';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import { asDate, assertRowVersion, D, fail } from '@/modules/purchase/orders/purchase.util';
import { DocumentNumberService } from '@/modules/shared/number-series/document-number.service';
import { CreateSalesOrderDto, NoteDto, ReasonDto, RowVersionDto, SalesOrderListQueryDto, UpdateSalesOrderDto } from '../dto/sales.dto';
import { asDb, dateOnly, dateRange, optionalDate, SalesSupportService, SalesTx } from '../sales-support.service';
import { SALES_ERROR } from '../sales.constants';

type Order = Prisma.SalesOrderGetPayload<{ include: { lines: true } }>;

const sum = (lines: { [key: string]: unknown }[], key: string) =>
  lines.reduce((total, line) => total.add(D(line[key] as Prisma.Decimal)), D(0));

/** Creating or confirming an order moves no stock and posts nothing to accounts. */
@Injectable()
export class SalesOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SalesSupportService,
    private readonly numbers: DocumentNumberService,
  ) {}

  async list(companyId: string, query: SalesOrderListQueryDto) {
    const company = parseBigIntId(companyId, 'companyId');
    const { page, limit, skip } = getPaginationParams(query as never);
    const search = query.search?.trim();
    const orderDate = dateRange(query.dateFrom, query.dateTo);
    const where: Prisma.SalesOrderWhereInput = {
      companyId: company,
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerId ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.salespersonUserId ? { salespersonUserId: BigInt(query.salespersonUserId) } : {}),
      ...(orderDate ? { orderDate } : {}),
      ...(search
        ? {
            OR: [
              { salesOrderNo: { contains: search, mode: 'insensitive' } },
              { customer: { name: { contains: search, mode: 'insensitive' } } },
              { customerPo: { customerPoNo: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        orderBy: { salesOrderId: 'desc' },
        skip,
        take: limit,
        include: {
          customer: { select: { name: true } },
          currency: { select: { code: true } },
          customerPo: { select: { customerPoNo: true } },
          lines: { select: { orderedQty: true, deliveredQty: true } },
        },
      }),
      this.prisma.salesOrder.count({ where }),
    ]);
    const names = await this.support.userNames(rows.map((row) => row.salespersonUserId));
    return serialize(
      toPaginatedResult(
        rows.map((row) => {
          const delivered = sum(row.lines, 'deliveredQty');
          return {
            salesOrderId: row.salesOrderId,
            salesOrderNo: row.salesOrderNo,
            orderDate: dateOnly(row.orderDate),
            customerId: row.customerId,
            customerName: row.customer.name,
            customerPoId: row.customerPoId,
            customerPoNo: row.customerPo.customerPoNo,
            currencyCode: row.currency.code,
            taxableTotal: row.taxableTotal,
            requestedDeliveryDate: dateOnly(row.requestedDeliveryDate),
            status: row.status,
            deliveredQty: delivered,
            balanceQty: sum(row.lines, 'orderedQty').sub(delivered),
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
    return this.numbers.previewNext(parseBigIntId(companyId, 'companyId'), 'SALES_ORDER').then((number) => ({ number }));
  }

  async detail(companyId: string, id: string) {
    const company = parseBigIntId(companyId, 'companyId');
    const order = await this.prisma.salesOrder.findFirst({
      where: { salesOrderId: parseBigIntId(id, 'salesOrderId'), companyId: company },
      include: {
        company: { select: { name: true, addressLine1: true, city: true, state: true, taxNumber: true } },
        branch: { select: { name: true } },
        customer: {
          select: {
            customerId: true,
            customerCode: true,
            name: true,
            addresses: { where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { customerAddressId: 'asc' }] },
            taxIdentifiers: { where: { isActive: true }, orderBy: { isPrimary: 'desc' } },
          },
        },
        enquiry: { select: { enquiryId: true, enquiryNo: true } },
        quotation: { select: { quotationId: true, quotationNo: true } },
        revision: { select: { revisionNo: true } },
        customerPo: { select: { customerPoId: true, customerPoNo: true, poDate: true } },
        currency: { select: { code: true } },
        lines: { orderBy: { lineNo: 'asc' }, include: { uom: { select: { code: true } } } },
      },
    });
    if (!order) throw new NotFoundException('Sales order');
    const [names, history] = await Promise.all([
      this.support.userNames([order.salespersonUserId, order.createdBy, order.approvedBy, order.cancelledBy]),
      this.support.history(company, 'SALES_ORDER', order.salesOrderId),
    ]);
    const nameOf = (userId: bigint | null) => (userId ? names.get(userId.toString()) ?? '' : '');
    const { currency, revision, branch, ...header } = order;
    return serialize({
      ...header,
      orderDate: dateOnly(order.orderDate),
      requestedDeliveryDate: dateOnly(order.requestedDeliveryDate),
      currencyCode: currency.code,
      revisionNo: revision.revisionNo,
      branchName: branch?.name ?? null,
      customerPo: { ...order.customerPo, poDate: dateOnly(order.customerPo.poDate) },
      salespersonName: nameOf(order.salespersonUserId),
      createdByName: nameOf(order.createdBy),
      approvedByName: nameOf(order.approvedBy),
      cancelledByName: nameOf(order.cancelledBy),
      lines: order.lines.map(({ uom, ...line }) => ({ ...line, uomCode: uom.code, deliveryDate: dateOnly(line.deliveryDate) })),
      history,
    });
  }

  async create(companyId: string, dto: CreateSalesOrderDto, user: AuthenticatedUser, key?: string) {
    if (dto.confirm && !checkPermissionCode(user, 'sales_orders:approve')) {
      throw new ForbiddenException('You can create the order, but someone else has to confirm it');
    }
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const customerPoId = BigInt(dto.customerPoId);
    const { id } = await this.support.run(company, actor, 'POST sales-orders', key, dto, async (tx) => {
      // The lock makes a second request wait, then see the order made by the first.
      await this.support.lock(tx, 'customer_purchase_orders', 'customer_po_id', customerPoId, company);
      const po = await tx.customerPurchaseOrder.findUniqueOrThrow({
        where: { customerPoId },
        include: { lines: { orderBy: { lineNo: 'asc' } }, revision: true, quotation: true },
      });
      if (po.status !== 'VERIFIED') fail('Verify the customer PO before creating a sales order', SALES_ERROR.PO_NOT_VERIFIED);
      const existing = await tx.salesOrder.findFirst({ where: { customerPoId, status: { not: 'CANCELLED' } }, select: { salesOrderNo: true } });
      if (existing) {
        fail(`${existing.salesOrderNo} was already created from customer PO ${po.customerPoNo}`, SALES_ERROR.SO_EXISTS, HttpStatus.CONFLICT);
      }
      this.assertDates(dto);
      const delivery = this.deliveryByLine(dto, po.lines.map((line) => line.customerPoLineId));
      const status = dto.confirm ? 'CONFIRMED' : 'DRAFT';
      const order = await tx.salesOrder.create({
        data: {
          companyId: company,
          branchId: await this.support.branch(tx, company, dto.branchId),
          salesOrderNo: await this.numbers.reserve(asDb(tx), company, 'SALES_ORDER', asDate(dto.orderDate)),
          orderDate: asDate(dto.orderDate),
          customerId: po.customerId,
          enquiryId: po.quotation.enquiryId,
          quotationId: po.quotationId,
          revisionId: po.revisionId,
          customerPoId,
          currencyId: po.currencyId,
          salespersonUserId: await this.support.salesperson(tx, company, dto.salespersonUserId, po.quotation.salespersonUserId, user),
          status,
          requestedDeliveryDate: optionalDate(dto.requestedDeliveryDate),
          deliveryTerms: po.deliveryTerms,
          deliveryLocation: dto.deliveryLocation ?? po.deliveryLocation,
          paymentTerms: po.paymentTerms,
          warranty: po.revision.warranty,
          installation: po.revision.installation,
          freightTerms: po.revision.freightTerms,
          otherTerms: po.revision.otherTerms,
          notes: dto.notes ?? null,
          internalNotes: dto.internalNotes ?? null,
          subtotal: po.subtotal,
          discountTotal: po.discountTotal,
          taxableTotal: po.taxableTotal,
          taxTotal: po.taxTotal,
          freightAmount: po.freightAmount,
          otherCharges: po.otherCharges,
          grandTotal: po.grandTotal,
          ...(dto.confirm ? { approvedBy: actor, approvedAt: new Date() } : {}),
          createdBy: actor,
          lines: {
            create: po.lines.map((line) => {
              const chosen = delivery.get(line.customerPoLineId.toString());
              return {
                companyId: company,
                lineNo: line.lineNo,
                customerPoLineId: line.customerPoLineId,
                itemId: line.itemId,
                itemCode: line.itemCode,
                itemName: line.itemName,
                specification: line.specification,
                orderedQty: line.quantity,
                uomId: line.uomId,
                unitPrice: line.unitPrice,
                discountType: line.discountType,
                discountValue: line.discountValue,
                taxPct: line.taxPct,
                grossAmount: line.grossAmount,
                discountAmount: line.discountAmount,
                taxableAmount: line.taxableAmount,
                taxAmount: line.taxAmount,
                lineTotal: line.lineTotal,
                deliveryDate: optionalDate(chosen?.deliveryDate ?? dto.requestedDeliveryDate) ?? line.deliveryDate,
                deliveryLocation: chosen?.deliveryLocation ?? dto.deliveryLocation ?? po.deliveryLocation,
              };
            }),
          },
        },
      });
      await this.support.record(tx, company, actor, 'SALES_ORDER', order.salesOrderId, {
        action: 'CREATED', to: status, note: `From customer PO ${po.customerPoNo}`,
      });
      await this.support.record(tx, company, actor, 'CUSTOMER_PO', customerPoId, { action: 'ORDER_CREATED', note: order.salesOrderNo });
      await this.moveEnquiry(tx, company, actor, order.enquiryId, 'CONVERTED', order.salesOrderNo);
      return { id: order.salesOrderId.toString() };
    });
    return this.detail(companyId, id);
  }

  update(companyId: string, id: string, dto: UpdateSalesOrderDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, order, company, actor) => {
      this.assertStatus(order, ['DRAFT'], 'Only a draft order can be edited');
      this.assertDates(dto);
      const delivery = this.deliveryByLine(dto, order.lines.map((line) => line.customerPoLineId));
      await tx.salesOrder.update({
        where: { salesOrderId: order.salesOrderId },
        data: {
          orderDate: asDate(dto.orderDate),
          branchId: await this.support.branch(tx, company, dto.branchId),
          requestedDeliveryDate: optionalDate(dto.requestedDeliveryDate),
          deliveryLocation: dto.deliveryLocation ?? null,
          notes: dto.notes ?? null,
          internalNotes: dto.internalNotes ?? null,
          salespersonUserId: await this.support.salesperson(tx, company, dto.salespersonUserId, order.salespersonUserId, user),
        },
      });
      for (const line of order.lines) {
        const chosen = delivery.get(line.customerPoLineId.toString());
        if (!chosen) continue;
        await tx.salesOrderLine.update({
          where: { salesOrderLineId: line.salesOrderLineId },
          data: { deliveryDate: optionalDate(chosen.deliveryDate), deliveryLocation: chosen.deliveryLocation ?? null },
        });
      }
      await this.support.record(tx, company, actor, 'SALES_ORDER', order.salesOrderId, { action: 'EDITED', from: 'DRAFT', to: 'DRAFT' });
    });
  }

  submit(companyId: string, id: string, dto: RowVersionDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, order, company, actor) => {
      this.assertStatus(order, ['DRAFT'], 'Only a draft order can be sent for approval');
      await this.move(tx, order, company, actor, 'PENDING_APPROVAL', 'SUBMITTED');
    });
  }

  confirm(companyId: string, id: string, dto: NoteDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, order, company, actor) => {
      this.assertStatus(order, ['DRAFT', 'PENDING_APPROVAL'], 'This order is already confirmed or closed');
      await this.move(tx, order, company, actor, 'CONFIRMED', 'CONFIRMED', dto.note, { approvedBy: actor, approvedAt: new Date() });
    });
  }

  returnToDraft(companyId: string, id: string, dto: ReasonDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, order, company, actor) => {
      this.assertStatus(order, ['PENDING_APPROVAL'], 'Only an order waiting for approval can be returned');
      await this.move(tx, order, company, actor, 'DRAFT', 'RETURNED', dto.reason);
    });
  }

  cancel(companyId: string, id: string, dto: ReasonDto, user: AuthenticatedUser) {
    return this.change(companyId, id, dto.rowVersion, user, async (tx, order, company, actor) => {
      this.assertStatus(order, ['DRAFT', 'PENDING_APPROVAL', 'CONFIRMED'], 'This order can no longer be cancelled');
      const started = order.lines.some((line) => line.plannedQty.gt(0) || line.producedQty.gt(0) || line.deliveredQty.gt(0));
      if (started) fail('Work has started on this order, so it cannot be cancelled', SALES_ERROR.SO_STARTED, HttpStatus.CONFLICT);
      await this.move(tx, order, company, actor, 'CANCELLED', 'CANCELLED', dto.reason, {
        cancelReason: dto.reason, cancelledBy: actor, cancelledAt: new Date(),
      });
      await this.support.record(tx, company, actor, 'CUSTOMER_PO', order.customerPoId, { action: 'ORDER_CANCELLED', note: order.salesOrderNo });
      if (order.enquiryId) {
        const live = await tx.salesOrder.count({ where: { enquiryId: order.enquiryId, status: { not: 'CANCELLED' } } });
        if (!live) await this.moveEnquiry(tx, company, actor, order.enquiryId, 'QUOTED', `${order.salesOrderNo} cancelled`);
      }
    });
  }

  private async change(
    companyId: string,
    id: string,
    rowVersion: number,
    user: AuthenticatedUser,
    work: (tx: SalesTx, order: Order, company: bigint, actor: bigint) => Promise<void>,
  ) {
    const company = parseBigIntId(companyId, 'companyId');
    const actor = parseBigIntId(user.sub, 'userId');
    const salesOrderId = parseBigIntId(id, 'salesOrderId');
    await this.support.run(company, actor, '', undefined, null, async (tx) => {
      await this.support.lock(tx, 'sales_orders', 'sales_order_id', salesOrderId, company);
      const order = await tx.salesOrder.findUniqueOrThrow({ where: { salesOrderId }, include: { lines: true } });
      assertRowVersion(order.rowVersion, rowVersion);
      await work(tx, order, company, actor);
      await tx.salesOrder.update({
        where: { salesOrderId },
        data: { rowVersion: { increment: 1 }, updatedBy: actor, updatedAt: new Date() },
      });
    });
    return this.detail(companyId, id);
  }

  private async move(
    tx: SalesTx,
    order: Order,
    company: bigint,
    actor: bigint,
    status: string,
    action: string,
    note?: string,
    extra: Prisma.SalesOrderUncheckedUpdateInput = {},
  ) {
    await tx.salesOrder.update({ where: { salesOrderId: order.salesOrderId }, data: { ...extra, status } });
    await this.support.record(tx, company, actor, 'SALES_ORDER', order.salesOrderId, { action, from: order.status, to: status, note });
  }

  private async moveEnquiry(tx: SalesTx, company: bigint, actor: bigint, enquiryId: bigint | null, to: 'CONVERTED' | 'QUOTED', note: string) {
    if (!enquiryId) return;
    const enquiry = await tx.customerEnquiry.findUniqueOrThrow({ where: { enquiryId } });
    if (enquiry.status === to) return;
    await tx.customerEnquiry.update({
      where: { enquiryId },
      data: { status: to, rowVersion: { increment: 1 }, updatedBy: actor, updatedAt: new Date() },
    });
    await this.support.record(tx, company, actor, 'ENQUIRY', enquiryId, { action: to, from: enquiry.status, to, note });
  }

  private assertStatus(order: { status: string }, allowed: string[], message: string) {
    if (!allowed.includes(order.status)) fail(message, SALES_ERROR.SO_STATUS);
  }

  private assertDates(dto: { orderDate: string; requestedDeliveryDate?: string; lines: { deliveryDate?: string }[] }) {
    if ([dto.requestedDeliveryDate, ...dto.lines.map((line) => line.deliveryDate)].some((date) => date && date < dto.orderDate)) {
      fail('Delivery date cannot be before the order date', SALES_ERROR.DATE_INVALID);
    }
  }

  private deliveryByLine(dto: Pick<CreateSalesOrderDto, 'lines'>, allowed: bigint[]) {
    const known = new Set(allowed.map(String));
    if (dto.lines.some((line) => !known.has(line.customerPoLineId))) {
      fail('A delivery line does not belong to this customer PO', SALES_ERROR.PO_LINE_INVALID);
    }
    return new Map(dto.lines.map((line) => [line.customerPoLineId, line]));
  }
}
