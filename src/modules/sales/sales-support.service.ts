import { Injectable } from '@nestjs/common';
import { Prisma, UserAuditAction } from '@prisma/client';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { NotFoundException } from '@/common/exceptions/business.exception';
import { parseBigIntId, serialize } from '@/common/utils/bigint.util';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import { asDate, audit, fail, PurchaseTx, withIdempotency } from '@/modules/purchase/orders/purchase.util';
import { SALES_DOCUMENTS, SALES_ERROR, SalesDocumentType } from './sales.constants';

export type SalesTx = PurchaseTx;

/** The app client is extended, so its transaction type differs from the one DocumentNumberService expects. */
export const asDb = (tx: SalesTx) => tx as unknown as Prisma.TransactionClient;

export interface HistoryEntry {
  revisionNo?: number;
  action: string;
  from?: string | null;
  to?: string | null;
  note?: string | null;
}

/** Date-only columns come back as midnight UTC. */
export const dateOnly = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : null);
export const optionalDate = (value: string | undefined) => (value ? asDate(value) : null);
/** Today in the business timezone, as YYYY-MM-DD. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export function dateRange(from?: string, to?: string) {
  if (!from && !to) return undefined;
  return { ...(from ? { gte: asDate(from) } : {}), ...(to ? { lte: asDate(to) } : {}) };
}

/** Lookups, history and transactions shared by the four sales documents. */
@Injectable()
export class SalesSupportService {
  constructor(private readonly prisma: PrismaService) {}

  /** With an Idempotency-Key a repeated request returns the first result instead of a second document. */
  run<T>(company: bigint, actor: bigint, endpoint: string, key: string | undefined, body: unknown, work: (tx: SalesTx) => Promise<T>) {
    return key?.trim()
      ? withIdempotency(this.prisma, company, actor, endpoint, key, body, work)
      : this.prisma.$transaction(work, { timeout: 30000, maxWait: 10000 });
  }

  /** Row lock, so two people cannot move the same document at once. */
  async lock(tx: SalesTx, table: 'customer_enquiries' | 'sales_quotations' | 'customer_purchase_orders' | 'sales_orders', idColumn: string, id: bigint, company: bigint) {
    const rows = await tx.$queryRawUnsafe<unknown[]>(
      `SELECT 1 FROM ${table} WHERE ${idColumn} = $1 AND company_id = $2 FOR UPDATE`,
      id,
      company,
    );
    if (!rows.length) throw new NotFoundException('Document');
  }

  async record(tx: SalesTx, company: bigint, actor: bigint, type: SalesDocumentType, documentId: bigint, entry: HistoryEntry) {
    await tx.salesDocumentStatusHistory.create({
      data: {
        companyId: company,
        documentType: type,
        documentId,
        revisionNo: entry.revisionNo ?? null,
        action: entry.action,
        fromStatus: entry.from ?? null,
        toStatus: entry.to ?? null,
        note: entry.note?.slice(0, 1000) ?? null,
        performedBy: actor,
      },
    });
    await audit(
      tx,
      company,
      actor,
      entry.action === 'CREATED' ? UserAuditAction.create : UserAuditAction.update,
      SALES_DOCUMENTS[type].auditName,
      documentId,
      entry,
    );
  }

  async history(company: bigint, type: SalesDocumentType, documentId: bigint) {
    const rows = await this.prisma.salesDocumentStatusHistory.findMany({
      where: { companyId: company, documentType: type, documentId },
      orderBy: { historyId: 'asc' },
    });
    const names = await this.userNames(rows.map((row) => row.performedBy));
    return serialize(rows.map((row) => ({ ...row, performedByName: names.get(row.performedBy.toString()) ?? '' })));
  }

  async userNames(ids: (bigint | null | undefined)[]) {
    const unique = [...new Set(ids.filter((id): id is bigint => id != null))];
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({
      where: { userId: { in: unique } },
      select: { userId: true, displayName: true, email: true },
    });
    return new Map(users.map((user) => [user.userId.toString(), user.displayName || user.email || '']));
  }

  async customer(tx: SalesTx, company: bigint, id: string | bigint) {
    const customer = await tx.customer.findFirst({
      where: { customerId: BigInt(id), companyId: company, deletedAt: null, isActive: true },
    });
    if (!customer) fail('Choose an active customer from the Customer master', SALES_ERROR.CUSTOMER_INVALID);
    return customer!;
  }

  /** Chosen salesperson, else the customer's account owner, else the person saving. */
  async salesperson(tx: SalesTx, company: bigint, chosen: string | undefined, fallback: bigint | null | undefined, user: AuthenticatedUser) {
    const isMember = (userId: bigint) =>
      tx.userCompany.findFirst({ where: { companyId: company, userId, status: 'active', deletedAt: null }, select: { userId: true } });
    if (chosen) {
      const id = parseBigIntId(chosen, 'salespersonUserId');
      if (!(await isMember(id))) fail('Choose a salesperson who works in this company', SALES_ERROR.SALESPERSON_INVALID);
      return id;
    }
    if (fallback && (await isMember(fallback))) return fallback;
    return parseBigIntId(user.sub, 'userId');
  }

  async currency(tx: SalesTx, id: string) {
    const currency = await tx.currency.findFirst({ where: { currencyId: BigInt(id), isActive: true, deletedAt: null } });
    if (!currency) fail('Choose an active currency', SALES_ERROR.CURRENCY_INVALID);
    return currency!.currencyId;
  }

  async branch(tx: SalesTx, company: bigint, id: string | undefined) {
    if (!id) return null;
    const branch = await tx.branch.findFirst({ where: { branchId: BigInt(id), companyId: company, deletedAt: null } });
    if (!branch) fail('Choose a branch of this company', SALES_ERROR.BRANCH_INVALID);
    return branch!.branchId;
  }

  /** Every item and unit must belong to the company. Returns items by id. */
  async items(tx: SalesTx, company: bigint, lines: { itemId?: string; uomId?: string }[]) {
    const itemIds = [...new Set(lines.flatMap((line) => (line.itemId ? [line.itemId] : [])))].map(BigInt);
    const uomIds = [...new Set(lines.flatMap((line) => (line.uomId ? [line.uomId] : [])))].map(BigInt);
    const [items, uoms] = await Promise.all([
      tx.item.findMany({
        where: { itemId: { in: itemIds }, companyId: company, deletedAt: null },
        select: { itemId: true, itemCode: true, description: true, inventoryUomId: true },
      }),
      tx.uom.count({ where: { uomId: { in: uomIds }, companyId: company, deletedAt: null } }),
    ]);
    if (items.length !== itemIds.length) fail('One of the items is not in the item master of this company', SALES_ERROR.ITEM_INVALID);
    if (uoms !== uomIds.length) fail('One of the units is not valid for this company', SALES_ERROR.UOM_INVALID);
    return new Map(items.map((item) => [item.itemId.toString(), item]));
  }
}
