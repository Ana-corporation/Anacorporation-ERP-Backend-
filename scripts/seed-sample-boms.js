/**
 * One-off sample BOMs for the Generate from BOM form.
 * Idempotent: skips a company that already has SAMPLE-MCH-PRESS.
 */
require('./apply-gcp-sql-env');

const { PrismaClient, BomLineType, BomScope, BomSourceType, BomStatus, BomType, MachineStatus, MachineType } = require('@prisma/client');

const prisma = new PrismaClient();

const TARGETS = [
  { companyId: 28n },
  { companyCode: 'DEMO_ACME' },
];

async function ensureItem(tx, companyId, uomId, itemCode, description) {
  const existing = await tx.item.findFirst({
    where: { companyId, itemCode, deletedAt: null },
    select: { itemId: true },
  });
  if (existing) return existing.itemId;
  const created = await tx.item.create({
    data: {
      companyId,
      itemCode,
      description,
      itemType: 'item',
      isInventoryItem: true,
      isPurchaseItem: true,
      inventoryUomId: uomId,
      status: 'active',
    },
    select: { itemId: true },
  });
  return created.itemId;
}

async function seedCompany(company) {
  const marker = await prisma.item.findFirst({
    where: { companyId: company.companyId, itemCode: 'SAMPLE-MCH-PRESS', deletedAt: null },
    select: { itemId: true },
  });
  if (marker) {
    console.log(`skip ${company.companyCode}: sample BOMs already exist`);
    return;
  }

  const uom = await prisma.uom.findFirst({
    where: { companyId: company.companyId, deletedAt: null, isActive: true },
    orderBy: { uomId: 'asc' },
    select: { uomId: true, code: true },
  });
  if (!uom) {
    console.log(`skip ${company.companyCode}: no unit of measure`);
    return;
  }

  const warehouse = await prisma.warehouse.findFirst({
    where: { companyId: company.companyId, deletedAt: null },
    orderBy: { warehouseId: 'asc' },
    select: { warehouseId: true },
  });

  await prisma.$transaction(async (tx) => {
    const pressId = await ensureItem(tx, company.companyId, uom.uomId, 'SAMPLE-MCH-PRESS', 'Conveyor Press 500');
    const sealerId = await ensureItem(tx, company.companyId, uom.uomId, 'SAMPLE-MCH-SEALER', 'Packaging Sealer 200');
    const frameId = await ensureItem(tx, company.companyId, uom.uomId, 'SAMPLE-PART-FRAME', 'Press frame');
    const bearingId = await ensureItem(tx, company.companyId, uom.uomId, 'SAMPLE-PART-BEARING', 'Bearing 6204');
    const motorId = await ensureItem(tx, company.companyId, uom.uomId, 'SAMPLE-PART-MOTOR', 'Drive motor 2HP');
    const sealBarId = await ensureItem(tx, company.companyId, uom.uomId, 'SAMPLE-PART-SEALBAR', 'Seal bar');
    const heaterId = await ensureItem(tx, company.companyId, uom.uomId, 'SAMPLE-PART-HEATER', 'Heating element');

    await tx.machine.create({
      data: {
        companyId: company.companyId,
        machineCode: 'SAMPLE-PRESS-500',
        name: 'Conveyor Press 500',
        machineType: MachineType.BASE,
        status: MachineStatus.ACTIVE,
        itemId: pressId,
      },
    });
    await tx.machine.create({
      data: {
        companyId: company.companyId,
        machineCode: 'SAMPLE-SEALER-200',
        name: 'Packaging Sealer 200',
        machineType: MachineType.BASE,
        status: MachineStatus.ACTIVE,
        itemId: sealerId,
      },
    });

    const pressBom = await createReleasedBom(tx, {
      companyId: company.companyId,
      bomNumber: 'BOM-SAMPLE-01',
      parentItemId: pressId,
      uom,
      nextCommonKey: 3,
      lines: [
        { lineType: BomLineType.MAIN, commonKey: '1', itemId: frameId, itemCode: 'SAMPLE-PART-FRAME', name: 'Press frame', qty: '1' },
        { lineType: BomLineType.SUB, commonKey: '1', parentKey: '1', itemId: bearingId, itemCode: 'SAMPLE-PART-BEARING', name: 'Bearing 6204', qty: '4' },
        { lineType: BomLineType.MAIN, commonKey: '2', itemId: motorId, itemCode: 'SAMPLE-PART-MOTOR', name: 'Drive motor 2HP', qty: '2' },
      ],
    });

    await createReleasedBom(tx, {
      companyId: company.companyId,
      bomNumber: 'BOM-SAMPLE-02',
      parentItemId: sealerId,
      uom,
      nextCommonKey: 2,
      lines: [
        { lineType: BomLineType.MAIN, commonKey: '1', itemId: sealBarId, itemCode: 'SAMPLE-PART-SEALBAR', name: 'Seal bar', qty: '1' },
        { lineType: BomLineType.SUB, commonKey: '1', parentKey: '1', itemId: heaterId, itemCode: 'SAMPLE-PART-HEATER', name: 'Heating element', qty: '2' },
      ],
    });

    if (warehouse) {
      await tx.stockBalance.upsert({
        where: {
          companyId_itemId_warehouseId_binKey: {
            companyId: company.companyId,
            itemId: bearingId,
            warehouseId: warehouse.warehouseId,
            binKey: 0n,
          },
        },
        update: { quantity: '1' },
        create: {
          companyId: company.companyId,
          itemId: bearingId,
          warehouseId: warehouse.warehouseId,
          binKey: 0n,
          quantity: '1',
        },
      });
    }

    console.log(
      `added ${company.companyCode} (${company.companyId}): BOM-SAMPLE-01 bomId=${pressBom.bomId}, BOM-SAMPLE-02`
    );
  });
}

async function createReleasedBom(tx, spec) {
  const bom = await tx.bom.create({
    data: {
      companyId: spec.companyId,
      bomNumber: spec.bomNumber,
      parentItemId: spec.parentItemId,
      bomType: BomType.MANUFACTURING,
      bomScope: BomScope.STANDARD,
      baseQuantity: '1',
      uomId: spec.uom.uomId,
      version: 1,
      isCurrentVersion: true,
      isDefault: true,
      status: BomStatus.RELEASED,
      nextCommonKey: spec.nextCommonKey,
      sourceType: BomSourceType.MANUAL,
      releasedAt: new Date(),
    },
    select: { bomId: true },
  });
  await tx.bom.update({
    where: { bomId: bom.bomId },
    data: { rootBomId: bom.bomId },
  });

  const mainIds = new Map();
  let lineNumber = 1;
  for (const line of spec.lines) {
    if (line.lineType !== BomLineType.MAIN) continue;
    const created = await tx.bomLine.create({
      data: {
        companyId: spec.companyId,
        bomId: bom.bomId,
        lineType: BomLineType.MAIN,
        commonKey: line.commonKey,
        componentItemId: line.itemId,
        quantity: line.qty,
        uomId: spec.uom.uomId,
        lineNumber,
        itemCodeSnapshot: line.itemCode,
        itemNameSnapshot: line.name,
        uomCodeSnapshot: spec.uom.code,
      },
      select: { bomLineId: true },
    });
    mainIds.set(line.commonKey, created.bomLineId);
    lineNumber += 1;
  }
  for (const line of spec.lines) {
    if (line.lineType !== BomLineType.SUB) continue;
    await tx.bomLine.create({
      data: {
        companyId: spec.companyId,
        bomId: bom.bomId,
        lineType: BomLineType.SUB,
        commonKey: line.commonKey,
        parentLineId: mainIds.get(line.parentKey),
        componentItemId: line.itemId,
        quantity: line.qty,
        uomId: spec.uom.uomId,
        lineNumber,
        itemCodeSnapshot: line.itemCode,
        itemNameSnapshot: line.name,
        uomCodeSnapshot: spec.uom.code,
      },
    });
    lineNumber += 1;
  }
  return bom;
}

async function main() {
  const companies = [];
  for (const target of TARGETS) {
    const company = await prisma.company.findFirst({
      where: target.companyId ? { companyId: target.companyId } : { companyCode: target.companyCode },
      select: { companyId: true, companyCode: true, name: true },
    });
    if (!company) {
      console.log(`missing company ${target.companyCode || target.companyId}`);
      continue;
    }
    companies.push(company);
  }
  for (const company of companies) {
    await seedCompany(company);
  }
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
