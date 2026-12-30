import type { Principal } from '@request-management/share';
import { CustomerCoordinationService } from './customer-coordination.service';

const day = (date: number) => new Date(Date.UTC(2026, 11, date));

function build() {
  const customers = {
    findFirst: jest.fn(() => Promise.resolve({ id: 'hq' })),
    findMany: jest.fn(() => Promise.resolve([{ id: 'bangna' }])),
  };
  const assets = {
    findMany: jest.fn((_args: { where: { customerId: { in: string[] } } }) =>
      Promise.resolve([
        { name: 'SIP สาย 1', productCode: 'P-SIP' },
        { name: 'SIP สาย 2', productCode: 'P-SIP' },
        { name: 'กล้อง', productCode: null },
      ]),
    ),
  };
  const tickets = {
    count: jest.fn((_args: { where: object }) => Promise.resolve(1)),
    findMany: jest.fn(({ select }: { select: object }) =>
      Promise.resolve(
        'workTypeId' in select
          ? [
              { workTypeId: 'sip', status: 'new', createdAt: day(1) },
              { workTypeId: 'sip', status: 'cancelled', createdAt: day(3) },
              { workTypeId: 'mpls', status: 'completed', createdAt: day(2) },
            ]
          : [],
      ),
    ),
  };
  const callLogs = {
    count: jest.fn(() => Promise.resolve(2)),
    findMany: jest.fn(() => Promise.resolve([])),
  };
  const service = new CustomerCoordinationService(
    customers as never,
    assets as never,
    tickets as never,
    callLogs as never,
    {
      findMany: () =>
        Promise.resolve([
          { id: 'sip', name: 'SIP Trunk', productCode: 'P-SIP' },
          { id: 'mpls', name: 'MPLS', productCode: null },
        ]),
    } as never,
    { visibleWhere: () => ({ seen: 'log' }) } as never,
    { visibleWhere: () => Promise.resolve({ seen: 'ticket' }) } as never,
  );
  return { service, customers, assets, tickets };
}

const viewer = (...permissions: string[]) =>
  ({
    userId: 'me',
    activeCompanyId: 'osd',
    ledUnitIds: [],
    scopedUnitIds: [],
    permissions: ['crm.customer.read', ...permissions],
  }) as unknown as Principal;
const everything = viewer(
  'c360.branches.read',
  'ticket.read',
  'calllog.read',
  'service.asset.read',
);

describe('แท็บการประสานงานในหน้าลูกค้า', () => {
  it('จำนวนที่ใช้อยู่มาจากทะเบียน จับคู่ด้วยรหัส SAP ที่จับคู่ไม่ได้ใช้ชื่อในทะเบียน', async () => {
    const { services } = await build().service.summary(everything, 'hq', false);
    expect(services).toEqual([
      {
        name: 'SIP Trunk',
        inUse: 2,
        openTickets: 1,
        tickets: 2,
        lastOpenedAt: day(3),
      },
      {
        name: 'กล้อง',
        inUse: 1,
        openTickets: 0,
        tickets: 0,
        lastOpenedAt: null,
      },
      {
        name: 'MPLS',
        inUse: 0,
        openTickets: 0,
        tickets: 1,
        lastOpenedAt: day(2),
      },
    ]);
  });

  it('รวมสาขาเมื่อเลือกและมีสิทธิ์เท่านั้น และนับเฉพาะใบที่เห็นได้', async () => {
    const own = { customerId: 'hq' };
    const all = { OR: [own, { customer: { headOfficeId: 'hq' } }] };
    for (const [actor, asked, mine, ids] of [
      [everything, true, all, ['hq', 'bangna']],
      [everything, false, own, ['hq']],
      [viewer('ticket.read', 'service.asset.read'), true, own, ['hq']],
    ] as const) {
      const { service, tickets, assets } = build();
      await service.summary(actor, 'hq', asked);
      expect(tickets.count.mock.calls[0][0].where).toMatchObject({
        companyId: 'osd',
        AND: [{ seen: 'ticket' }, mine],
      });
      expect(assets.findMany.mock.calls[0][0].where.customerId.in).toEqual(ids);
    }
  });

  it('ไม่มีสิทธิ์เมนูไหนไม่ได้ข้อมูลส่วนนั้น', async () => {
    const { service, assets, tickets } = build();
    const result = await service.summary(viewer('calllog.read'), 'hq', false);
    expect(result).toMatchObject({
      branchCount: 0,
      tickets: null,
      callLogs: { total: 6 },
      services: [],
    });
    expect(assets.findMany).not.toHaveBeenCalled();
    expect(tickets.findMany).not.toHaveBeenCalled();
  });

  it('มองไม่เห็นลูกค้าตอบ 404', async () => {
    const { service, customers } = build();
    customers.findFirst.mockResolvedValue(null as never);
    await expect(
      service.summary(everything, 'hq', false),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
