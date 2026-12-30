import {
  actionsFor,
  allowedFrom,
  TICKET_STATUSES,
  type TicketActor,
  type TicketFacts,
  type TicketStatus,
} from './ticket-rules';

const actor = (over: Partial<TicketActor> = {}): TicketActor => ({
  userId: 'me',
  permissions: ['ticket.read', 'ticket.create', 'ticket.work'],
  ledUnitIds: [],
  teamIds: [],
  ...over,
});
const ticket = (over: Partial<TicketFacts> = {}): TicketFacts => ({
  status: 'new',
  createdBy: 'someone',
  assigneeUserId: 'worker',
  assigneeOrgUnitId: 'noc',
  assigneeUnitId: 'noc',
  ...over,
});
/** ปุ่มของแต่ละสถานะ ตามลำดับ `TICKET_STATUSES`. */
const table = (facts: Partial<TicketFacts>, who: Partial<TicketActor>) =>
  Object.fromEntries(
    TICKET_STATUSES.map((status) => [
      status,
      actionsFor(ticket({ ...facts, status }), actor(who)).join(' '),
    ]),
  );

describe('ใครทำอะไรกับ Ticket ได้', () => {
  it('ผู้เปิด', () => {
    expect(table({ createdBy: 'me' }, {})).toEqual({
      new: 'assign cancel edit attach',
      returned: 'resubmit cancel edit attach',
      in_progress: 'assign cancel edit attach',
      on_hold: 'assign cancel edit attach',
      finished: 'complete reopen attach',
      completed: '',
      cancelled: '',
    });
  });

  it('ผู้รับ', () => {
    expect(table({ assigneeUserId: 'me' }, {})).toEqual({
      new: 'receive assign return',
      returned: '',
      in_progress: 'hold finish assign return report',
      on_hold: 'resume assign report',
      finished: '',
      completed: '',
      cancelled: '',
    });
  });

  it('คนในทีมทำได้เฉพาะตอนที่ยังไม่มีคนรับ', () => {
    const team = { teamIds: ['noc'] };
    expect(table({ assigneeUserId: null }, team)).toMatchObject({
      new: 'receive return',
      in_progress: 'return',
      on_hold: '',
    });
    expect(Object.values(table({}, team)).join('')).toBe('');
  });

  it('หัวหน้าทีม และหัวหน้าของผู้รับที่มาจากทีมอื่น', () => {
    const expected = {
      new: 'assign return cancel',
      returned: '',
      in_progress: 'hold assign return cancel',
      on_hold: 'resume assign cancel',
      finished: '',
      completed: '',
      cancelled: '',
    };
    expect(table({}, { ledUnitIds: ['noc'] })).toEqual(expected);
    expect(
      table({ assigneeUnitId: 'voice' }, { ledUnitIds: ['voice'] }),
    ).toEqual(expected);
    // หัวหน้ารับงานที่ยังไม่มีคนรับเองได้
    expect(
      actionsFor(
        ticket({ assigneeUserId: null, assigneeUnitId: null }),
        actor({ ledUnitIds: ['noc'] }),
      ),
    ).toContain('receive');
  });

  it('ผู้มี ticket.close ปิดและตีกลับได้โดยไม่ต้องเป็นผู้เปิด', () => {
    expect(table({}, { permissions: ['ticket.close'] })).toMatchObject({
      in_progress: '',
      finished: 'complete reopen',
      completed: '',
    });
  });

  it('ไม่มีสิทธิ์ของบทบาทนั้น แม้ชื่ออยู่บนใบก็ทำไม่ได้', () => {
    const reader = { permissions: ['ticket.read'] as const };
    for (const facts of [{ createdBy: 'me' }, { assigneeUserId: 'me' }])
      expect(Object.values(table(facts, reader)).join('')).toBe('');
  });

  it('คนที่ไม่เกี่ยวข้องทำอะไรไม่ได้', () => {
    expect(Object.values(table({}, {})).join('')).toBe('');
  });

  it('แยกสถานะที่ทำไม่ได้ออกจากคนที่ไม่มีสิทธิ์', () => {
    const from = (action: Parameters<typeof allowedFrom>[0]) =>
      TICKET_STATUSES.filter((status: TicketStatus) =>
        allowedFrom(action, status),
      );
    expect(from('finish')).toEqual(['in_progress']);
    expect(from('cancel')).toEqual([
      'new',
      'returned',
      'in_progress',
      'on_hold',
    ]);
  });
});
