import type { Principal } from '@request-management/share';
import {
  TICKET_NOTICES,
  TICKET_REMINDER_RULES,
  type TicketNotice,
  type TicketReminderRule,
} from '../notifications/coordination-notification-rules';
import { TicketNoticesService } from './ticket-notices.service';

/** crm มีหัวหน้า bossCrm · noc มีหัวหน้า bossNoc ใต้ exec. */
const HEADS: Record<string, string> = {
  crm: 'bossCrm',
  noc: 'bossNoc',
  tech: 'exec',
};
const ABOVE: Record<string, string[]> = {
  crm: ['crm', 'company'],
  noc: ['noc', 'tech', 'company'],
};

const taken = {
  id: 't',
  companyId: 'osd',
  ticketNo: 'TK-1',
  subject: 'โทรไม่ออก',
  createdBy: 'opener',
  assigneeUserId: 'worker' as string | null,
  assigneeOrgUnitId: 'noc' as string | null,
  unlistedCustomerName: 'ร้าน',
  customer: null,
  assignee: { displayName: 'ช่าง' } as { displayName: string } | null,
  assigneeUnit: { name: 'NOC' },
  slaClock: null,
};
const queued = { ...taken, assigneeUserId: null, assignee: null };

function build(
  ticket: object = taken,
  { enabled = true, gone = '', closedHead = '' } = {},
) {
  const ticketNotice = jest.fn(
    (_users: string[], _company: string, _id: string, ..._rest: unknown[]) =>
      Promise.resolve(),
  );
  const service = new TicketNoticesService(
    { findFirst: () => Promise.resolve(ticket) } as never,
    { idsInTeam: () => Promise.resolve(['extra', 'clerk']) } as never,
    {
      workersAmong: (_company: string, ids: string[]) =>
        Promise.resolve(ids.filter((id) => id !== 'clerk')),
    } as never,
    {
      ancestorIdsOf: (unit: string) => Promise.resolve(ABOVE[unit]),
      descendantIdsOf: (unit: string) => Promise.resolve([unit]),
      findMany: ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in
            .filter((id) => HEADS[id] && HEADS[id] !== closedHead)
            .map((id) => ({ id, managerUserId: HEADS[id] })),
        ),
    } as never,
    {
      orgUnitIdOf: (user: string) =>
        Promise.resolve(['opener', 'bossCrm'].includes(user) ? 'crm' : 'noc'),
      idsInUnits: () => Promise.resolve(['worker', 'mate']),
      findMany: ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in
            .filter((id) => id !== gone)
            .map((id) => ({ id, displayName: id })),
        ),
      displayNamesOf: () => Promise.resolve(new Map([['opener', 'ผู้เปิด']])),
    } as never,
    { of: () => Promise.resolve({ enabled }) } as never,
    { ticketNotice } as never,
  );
  return { service, ticketNotice };
}

const by = (userId: string) =>
  ({
    userId,
    displayName: userId,
    activeCompanyId: 'osd',
  }) as Principal;

async function told(
  notice: TicketNotice,
  actor = 'someone',
  ticket: object = taken,
) {
  const { service, ticketNotice } = build(ticket);
  await service.happened(by(actor), 't', notice);
  return ticketNotice.mock.calls[0][0].sort();
}

const bosses = ['bossCrm', 'bossNoc'];

/** หนึ่งแถวต่อหนึ่งเหตุการณ์ในตารางที่ผู้ใช้อนุมัติ. */
describe('ใครได้แจ้งเตือนเมื่อเกิดเหตุการณ์', () => {
  const table: Record<TicketNotice, string[]> = {
    created: ['worker'],
    received: ['opener', ...bosses],
    held: ['opener', 'worker', ...bosses],
    resumed: ['opener', ...bosses],
    finished: ['opener', ...bosses],
    reopened: ['worker', ...bosses],
    completed: ['opener', ...bosses],
    cancelled: ['opener', 'worker', ...bosses],
    assigned: ['worker'],
    commented: ['opener', 'worker', ...bosses],
    work_logged: ['opener', 'worker'],
    returned: ['opener'],
    resubmitted: ['worker'],
  };
  it.each(TICKET_NOTICES)('%s', async (notice) => {
    await expect(told(notice)).resolves.toEqual([...table[notice]].sort());
  });

  it('ส่งให้ทีม: หัวหน้า สมาชิกประจำ และสมาชิกเพิ่มที่ทำ Ticket ได้', async () => {
    for (const notice of ['created', 'assigned', 'resubmitted'] as const)
      await expect(told(notice, 'opener', queued)).resolves.toEqual([
        'bossNoc',
        'extra',
        'mate',
        'worker',
      ]);
  });

  it('ยังไม่มีคนรับ: ความเห็นและยกเลิกไม่ส่งทั้งทีม', async () => {
    await expect(told('commented', 'opener', queued)).resolves.toEqual(bosses);
    await expect(told('cancelled', 'opener', queued)).resolves.toEqual(bosses);
  });

  it('คนที่กดเองไม่ได้ และหัวหน้าที่ทำเองไม่ได้สำเนาของตัวเอง', async () => {
    await expect(told('held', 'worker')).resolves.toEqual([
      'bossCrm',
      'bossNoc',
      'opener',
    ]);
    // หัวหน้าทีมรับงานเอง สำเนาขึ้นไปอีกระดับ
    await expect(
      told('received', 'bossNoc', { ...taken, assigneeUserId: 'bossNoc' }),
    ).resolves.toEqual(['bossCrm', 'exec', 'opener']);
  });

  it('หลายบทบาทในคนเดียวได้ข้อความเดียว', async () => {
    await expect(
      told('commented', 'x', { ...taken, assigneeUserId: 'opener' }),
    ).resolves.toEqual(['bossCrm', 'bossNoc', 'opener']);
  });

  it('หัวหน้าทีมถูกปิดบัญชี ส่งหัวหน้าระดับถัดไปแทน', async () => {
    const { service } = build(queued, { closedHead: 'bossNoc' });
    await expect(
      service.reminderRecipients('t', 'osd', 'ticket.overdue'),
    ).resolves.toEqual([{ id: 'exec', displayName: 'exec' }]);
  });

  it('คนที่ออกแล้วไม่ได้ ปิดกติกาแล้วไม่ส่ง และส่งไม่สำเร็จไม่ทำให้งานล้ม', async () => {
    const left = build(taken, { gone: 'bossNoc' });
    await left.service.happened(by('x'), 't', 'received');
    expect(left.ticketNotice.mock.calls[0][0]).toEqual(['opener', 'bossCrm']);

    const off = build(taken, { enabled: false });
    await off.service.happened(by('x'), 't', 'received');
    expect(off.ticketNotice).not.toHaveBeenCalled();

    const broken = build(null as never);
    await expect(
      broken.service.happened(by('x'), 't', 'received'),
    ).resolves.toBeUndefined();
  });
});

describe('ใครได้การเตือนตามเวลา', () => {
  const table: Record<TicketReminderRule, [string[], string[]]> = {
    // [มีผู้รับแล้ว, ยังไม่มีคนรับ]
    'ticket.unaccepted': [
      ['worker', 'bossNoc'],
      ['bossNoc', 'worker', 'mate', 'extra'],
    ],
    'ticket.time_first': [['worker', 'bossNoc'], ['bossNoc']],
    'ticket.time_second': [
      ['bossNoc', 'exec'],
      ['bossNoc', 'exec'],
    ],
    'ticket.time_third': [
      ['worker', 'opener'],
      ['bossNoc', 'opener'],
    ],
    'ticket.on_hold': [
      ['worker', 'opener'],
      ['bossNoc', 'opener'],
    ],
    'ticket.due': [
      ['bossNoc', 'exec'],
      ['bossNoc', 'exec'],
    ],
    'ticket.overdue': [['worker', 'bossNoc'], ['bossNoc']],
    'ticket.overdue_head': [
      ['bossNoc', 'exec'],
      ['bossNoc', 'exec'],
    ],
    'ticket.uncompleted': [
      ['opener', 'bossCrm'],
      ['opener', 'bossCrm'],
    ],
  };
  it.each(TICKET_REMINDER_RULES)('%s', async (code) => {
    const ids = async (ticket: object) =>
      (await build(ticket).service.reminderRecipients('t', 'osd', code)).map(
        ({ id }) => id,
      );
    await expect(ids(taken)).resolves.toEqual(table[code][0]);
    await expect(ids(queued)).resolves.toEqual(table[code][1]);
  });
});
