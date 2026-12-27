import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ForbiddenException } from '@/common/exceptions/business.exception';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { parseBigIntId, serialize } from '@/common/utils/bigint.util';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import { checkPermissionCode } from '@/common/utils/permission-check.util';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import { asDate } from '@/modules/purchase/orders/purchase.util';
import { dateOnly, SalesSupportService, today } from '../sales-support.service';
import { SALES_DOCUMENTS, SalesDocumentType } from '../sales.constants';

const SOON_DAYS = 14;

/** Each block is returned only to users who can view that document; the others are null. */
@ApiTags('Sales dashboard')
@ApiBearerAuth()
@Controller('companies/:companyId/sales-dashboard')
export class SalesDashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SalesSupportService,
  ) {}

  @Get()
  async summary(@Param('companyId') companyId: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    const company = parseBigIntId(companyId, 'companyId');
    const types = (Object.keys(SALES_DOCUMENTS) as SalesDocumentType[]).filter((type) =>
      checkPermissionCode(user, `${SALES_DOCUMENTS[type].resource}:view`),
    );
    if (!types.length) throw new ForbiddenException('Insufficient permissions');
    const can = (type: SalesDocumentType) => types.includes(type);
    const from = asDate(today());
    const until = new Date(from.getTime() + SOON_DAYS * 86_400_000);
    const byStatus = (rows: { status: string; _count: number }[]) => Object.fromEntries(rows.map((row) => [row.status, row._count]));

    const [enquiries, quotations, customerPos, orders, expiring, awaitingOrder, orderValue, deliveries, activity] = await Promise.all([
      can('ENQUIRY') ? this.prisma.customerEnquiry.groupBy({ by: ['status'], where: { companyId: company }, _count: true }) : null,
      can('QUOTATION') ? this.prisma.salesQuotation.groupBy({ by: ['status'], where: { companyId: company }, _count: true }) : null,
      can('CUSTOMER_PO') ? this.prisma.customerPurchaseOrder.groupBy({ by: ['status'], where: { companyId: company }, _count: true }) : null,
      can('SALES_ORDER') ? this.prisma.salesOrder.groupBy({ by: ['status'], where: { companyId: company }, _count: true }) : null,
      can('QUOTATION')
        ? this.prisma.salesQuotationRevision.findMany({
            where: { companyId: company, status: 'SENT', validUntil: { gte: from, lte: until } },
            orderBy: { validUntil: 'asc' },
            take: 8,
            include: { currency: { select: { code: true } }, quotation: { select: { quotationNo: true, customer: { select: { name: true } } } } },
          })
        : [],
      can('CUSTOMER_PO')
        ? this.prisma.customerPurchaseOrder.count({
            where: { companyId: company, status: 'VERIFIED', salesOrders: { none: { status: { not: 'CANCELLED' } } } },
          })
        : 0,
      can('SALES_ORDER')
        ? this.prisma.salesOrder.groupBy({
            by: ['currencyId'],
            where: { companyId: company, status: { notIn: ['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'] } },
            _sum: { taxableTotal: true },
            _count: true,
          })
        : [],
      can('SALES_ORDER')
        ? this.prisma.salesOrder.findMany({
            where: {
              companyId: company,
              status: { in: ['CONFIRMED', 'IN_PROGRESS', 'PARTIALLY_DELIVERED'] },
              requestedDeliveryDate: { not: null },
            },
            orderBy: { requestedDeliveryDate: 'asc' },
            take: 8,
            include: { customer: { select: { name: true } } },
          })
        : [],
      this.prisma.salesDocumentStatusHistory.findMany({
        where: { companyId: company, documentType: { in: types } },
        orderBy: { historyId: 'desc' },
        take: 12,
      }),
    ]);

    const idsOf = (type: SalesDocumentType) => [...new Set(activity.filter((row) => row.documentType === type).map((row) => row.documentId))];
    const [currencies, names, enquiryNos, quotationNos, poNos, orderNos] = await Promise.all([
      this.prisma.currency.findMany({ where: { currencyId: { in: orderValue.map((row) => row.currencyId) } }, select: { currencyId: true, code: true } }),
      this.support.userNames(activity.map((row) => row.performedBy)),
      this.prisma.customerEnquiry.findMany({ where: { enquiryId: { in: idsOf('ENQUIRY') } }, select: { enquiryId: true, enquiryNo: true } }),
      this.prisma.salesQuotation.findMany({ where: { quotationId: { in: idsOf('QUOTATION') } }, select: { quotationId: true, quotationNo: true } }),
      this.prisma.customerPurchaseOrder.findMany({ where: { customerPoId: { in: idsOf('CUSTOMER_PO') } }, select: { customerPoId: true, customerPoNo: true } }),
      this.prisma.salesOrder.findMany({ where: { salesOrderId: { in: idsOf('SALES_ORDER') } }, select: { salesOrderId: true, salesOrderNo: true } }),
    ]);
    const numbers = new Map<string, string>([
      ...enquiryNos.map((row) => [`ENQUIRY:${row.enquiryId}`, row.enquiryNo] as const),
      ...quotationNos.map((row) => [`QUOTATION:${row.quotationId}`, row.quotationNo] as const),
      ...poNos.map((row) => [`CUSTOMER_PO:${row.customerPoId}`, row.customerPoNo] as const),
      ...orderNos.map((row) => [`SALES_ORDER:${row.salesOrderId}`, row.salesOrderNo] as const),
    ]);

    return serialize({
      enquiries: enquiries && byStatus(enquiries),
      quotations: quotations && byStatus(quotations),
      customerPos: customerPos && byStatus(customerPos),
      salesOrders: orders && byStatus(orders),
      posAwaitingOrder: awaitingOrder,
      confirmedOrderValue: orderValue.map((row) => ({
        currencyCode: currencies.find((currency) => currency.currencyId === row.currencyId)?.code ?? '',
        orders: row._count,
        taxableTotal: row._sum.taxableTotal,
      })),
      expiringQuotations: expiring.map((row) => ({
        quotationId: row.quotationId,
        quotationNo: row.quotation.quotationNo,
        revisionNo: row.revisionNo,
        customerName: row.quotation.customer.name,
        currencyCode: row.currency.code,
        taxableTotal: row.taxableTotal,
        validUntil: dateOnly(row.validUntil),
      })),
      upcomingDeliveries: deliveries.map((row) => ({
        salesOrderId: row.salesOrderId,
        salesOrderNo: row.salesOrderNo,
        customerName: row.customer.name,
        requestedDeliveryDate: dateOnly(row.requestedDeliveryDate),
        status: row.status,
      })),
      recentActivity: activity.map((row) => ({
        historyId: row.historyId,
        documentType: row.documentType,
        documentId: row.documentId,
        documentNo: numbers.get(`${row.documentType}:${row.documentId}`) ?? '',
        revisionNo: row.revisionNo,
        action: row.action,
        toStatus: row.toStatus,
        performedByName: names.get(row.performedBy.toString()) ?? '',
        performedAt: row.performedAt,
      })),
    });
  }
}
