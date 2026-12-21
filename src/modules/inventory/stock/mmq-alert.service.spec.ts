import { Prisma } from '@prisma/client';
import { MmqAlertService } from './mmq-alert.service';
import { StockLocationKey } from './stock-posting.service';

const key: StockLocationKey = { itemId: 1n, branchId: 4n, warehouseId: 2n, storageBinId: 3n };

function balance(quantity: string) {
  return {
    itemId: 1n,
    warehouseId: 2n,
    storageBinId: 3n,
    binKey: 3n,
    branchId: 4n,
    quantity: new Prisma.Decimal(quantity),
    item: { itemCode: 'ANACAX00001', description: 'Cable', inventoryJson: { uomName: 'Nos' } },
    warehouse: { name: 'Electrical Store', warehouseCode: 'ELS-001', branch: { name: 'Chennai' } },
    storageBin: { binCode: 'A1-01', binName: 'A1' },
  };
}

function harness(quantity: string) {
  let episode: { mmqStockAlertId: bigint; status: string } | null = null;
  const tx = {
    mmqStockAlert: {
      findUnique: jest.fn(async () => episode),
      create: jest.fn(async ({ data }) => {
        episode = { mmqStockAlertId: 9n, status: data.status };
        return episode;
      }),
      update: jest.fn(async ({ data }) => {
        episode = { mmqStockAlertId: episode?.mmqStockAlertId ?? 9n, ...data };
        return episode;
      }),
      updateMany: jest.fn(async ({ data }) => {
        if (!episode || episode.status === 'OPEN') return { count: 0 };
        episode = { mmqStockAlertId: episode.mmqStockAlertId, status: data.status };
        return { count: 1 };
      }),
    },
  };
  const prisma = {
    companyItemSettings: {
      findUnique: jest.fn(async () => ({ mmqAlertBufferPercent: new Prisma.Decimal(25) })),
    },
    stockBalance: { findMany: jest.fn(async () => [balance(quantity)]) },
    itemWarehouseStock: {
      findMany: jest.fn(async () => [{ itemId: 1n, warehouseId: 2n, minimumQty: new Prisma.Decimal(10), mmqAlertBufferPercent: null as Prisma.Decimal | null }]),
    },
    user: {
      findMany: jest.fn(async () => [{ email: 'Admin@example.com' }, { email: 'admin@example.com' }, { email: 'buyer@example.com' }]),
    },
    mmqStockAlert: {
      update: jest.fn(async ({ data }) => {
        episode = { mmqStockAlertId: episode?.mmqStockAlertId ?? 9n, status: data.status ?? episode?.status };
        return episode;
      }),
    },
    mmqStockAlertDispatch: { create: jest.fn(async ({ data }) => data) },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const mail = { sendMail: jest.fn(async () => ({ sent: true })) };
  const service = new MmqAlertService(prisma as never, mail as never);
  return { service, prisma, mail, episode: () => episode, setQuantity: (next: string) => prisma.stockBalance.findMany.mockResolvedValue([balance(next)]) };
}

describe('MmqAlertService', () => {
  it('does not email while quantity stays above the threshold', async () => {
    const { service, mail, prisma } = harness('14');
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('uses the saved company buffer when deciding to email', async () => {
    const { service, mail, prisma } = harness('11');
    prisma.companyItemSettings.findUnique.mockResolvedValue({ mmqAlertBufferPercent: new Prisma.Decimal(10) });
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalled();
    const sent = mail.sendMail.mock.calls as unknown as Array<[{ html: string }]>;
    expect(sent[0][0].html).toContain('11');
    expect(sent[0][0].html).not.toContain('10 +');
  });

  it('uses the store buffer instead of the company default', async () => {
    const { service, mail, prisma } = harness('11');
    prisma.itemWarehouseStock.findMany.mockResolvedValue([
      { itemId: 1n, warehouseId: 2n, minimumQty: new Prisma.Decimal(10), mmqAlertBufferPercent: new Prisma.Decimal(10) },
    ]);
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalled();
  });

  it('emails admins and supply-chain editors once, then stays quiet until replenished', async () => {
    const { service, mail, prisma, setQuantity, episode } = harness('13');
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalledTimes(2);
    const sent = mail.sendMail.mock.calls as unknown as Array<[{ to: string; subject: string; html: string }]>;
    const first = sent[0][0];
    expect(first.to).toBe('Admin@example.com');
    expect(first.subject).toBe('⚠️ Low Stock Alert | ANACAX00001 | Cable | Chennai');
    expect(first.html).toContain('A1-01');
    expect(first.html).not.toContain('10 + 2.5 = 12.5');
    expect(first.html).not.toContain('Alert Configuration');
    expect(first.html).toContain('13');
    expect(first.html).not.toContain('ELEC-1001');
    const lookups = prisma.user.findMany.mock.calls as unknown as Array<[{ where: unknown }]>;
    const query = JSON.stringify(lookups[0][0].where, (_key, value) => (typeof value === 'bigint' ? value.toString() : value));
    expect(query).toContain('ADMIN');
    expect(query).toContain('items:edit');
    expect(episode()?.status).toBe('OPEN');

    setQuantity('8');
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalledTimes(2);

    setQuantity('20');
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalledTimes(2);
    expect(episode()?.status).toBe('RESOLVED');

    setQuantity('10');
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalledTimes(4);
    expect(episode()?.status).toBe('OPEN');
  });

  it('records a failure and allows another attempt after the send fails', async () => {
    const { service, mail, prisma, episode } = harness('9');
    mail.sendMail.mockRejectedValue(new Error('SMTP down'));
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalledTimes(6);
    const dispatches = prisma.mmqStockAlertDispatch.create.mock.calls as unknown as Array<[{ data: { status: string } }]>;
    const statuses = dispatches.map((call) => call[0].data.status);
    expect(statuses).toEqual(['FAILED', 'FAILED']);
    expect(episode()?.status).toBe('RESOLVED');

    mail.sendMail.mockResolvedValue({ sent: true });
    await service.notifyLocations(28n, [key]);
    expect(mail.sendMail).toHaveBeenCalledTimes(8);
  });
});
