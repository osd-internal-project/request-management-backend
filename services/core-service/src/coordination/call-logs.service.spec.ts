import type { Principal } from '@request-management/share';
import { CallLogFollowUpService } from './call-log-follow-up.service';
import { CallLogReader } from './call-log-reader.service';
import type { RecordCallLogDto, UpdateCallLogDto } from './call-logs.dto';
import { CallLogsService } from './call-logs.service';
import { CoordinationTimeline } from './coordination-timeline.service';
import type { OpenTicketDto } from './tickets.dto';

const actor = {
  userId: 'me',
  username: 'me',
  activeCompanyId: 'osd',
  isServiceAccount: false,
  permissions: ['ticket.create'],
} as unknown as Principal;

const open = {
  id: 'cl',
  companyId: 'osd',
  status: 'new',
  ownerUserId: 'me',
  followUpAt: null as Date | null,
  result: null as string | null,
  type: { requiresResult: true },
  ticket: null as { id: string } | null,
};

/** `moved` = จำนวนแถวที่ตรงเงื่อนไขตอนเขียน 0 คือมีคนเปลี่ยนไปก่อนแล้ว. */
function build(row: object = open, { moved = 1, requiresResult = true } = {}) {
  const callLogs = {
    create: jest.fn((_args: { data: object }) => Promise.resolve({ id: 'cl' })),
    updateMany: jest.fn((_args: { data: object }) =>
      Promise.resolve({ count: moved }),
    ),
  };
  const events = {
    findFirst: jest.fn(() => Promise.resolve({ seq: 4 })),
    create: jest.fn((_args: { data: { type: string } }) => Promise.resolve()),
  };
  const comments = { create: jest.fn(() => Promise.resolve()) };
  const numbers = {
    callLog: jest.fn(() => Promise.resolve('CL-1')),
    ticket: jest.fn(() => Promise.resolve('TK-1')),
    callLogWithTicket: jest.fn(() =>
      Promise.resolve({ callLogNo: 'CL-1', ticketNo: 'TK-1' }),
    ),
  };
  const tickets = {
    draft: jest.fn(() => Promise.resolve('draft')),
    open: jest.fn((..._args: unknown[]) => Promise.resolve('tk')),
  };
  const notices = { happened: jest.fn(() => Promise.resolve()) };
  const audit = { record: jest.fn(() => Promise.resolve()) };
  const reader = {
    require: jest.fn(() => Promise.resolve(row)),
    requireOwn: jest.fn(() => Promise.resolve(row)),
    detail: jest.fn(() => Promise.resolve('detail')),
    facts: jest
      .fn()
      .mockResolvedValueOnce({ subject: 'เดิม' })
      .mockResolvedValue({ subject: 'ใหม่' }),
  };
  const service = new CallLogsService(
    callLogs as never,
    comments as never,
    tickets as never,
    {} as never,
    {} as never,
    reader as never,
    {} as never,
    {
      callLog: (_actor: Principal, dto: { work_type_id?: string }) =>
        Promise.resolve({
          typeId: 't',
          subject: 's',
          workTypeId: dto.work_type_id,
        }),
      requiresResult: () => Promise.resolve(requiresResult),
    } as never,
    numbers as never,
    { orgUnitIdOf: () => Promise.resolve('unit') } as never,
    new CoordinationTimeline(events as never, {} as never, audit as never),
    notices as never,
    { execute: (work: (tx: string) => unknown) => work('tx') } as never,
  );
  const written = () => events.create.mock.calls.map(([args]) => args.data);
  return {
    service,
    callLogs,
    comments,
    numbers,
    tickets,
    audit,
    notices,
    written,
  };
}

const create = (input: Partial<RecordCallLogDto>) => input as RecordCallLogDto;

describe('บันทึก Call log', () => {
  it('จบแล้วต้องมีผลลัพธ์ และไม่เสียเลขถ้าไม่ผ่าน', async () => {
    const { service, numbers } = build();
    await expect(
      service.create(actor, create({ outcome: 'close' })),
    ).rejects.toMatchObject({ details: [{ field: 'result' }] });
    expect(numbers.callLog).not.toHaveBeenCalled();
  });

  it('ประเภทที่ไม่ต้องลงผลปิดได้เลย', async () => {
    const { service, callLogs, written } = build(open, {
      requiresResult: false,
    });
    await service.create(actor, create({ outcome: 'close' }));
    expect(callLogs.create.mock.calls[0][0].data).toMatchObject({
      status: 'closed',
      ownerUserId: 'me',
      ownerOrgUnitId: 'unit',
    });
    expect(written().map(({ type }) => type)).toEqual(['created', 'closed']);
  });

  it('ติดตามต่อโดยไม่ใส่วันได้ และไม่เก็บผลลัพธ์ที่ค้างในฟอร์ม', async () => {
    const { service, callLogs, written } = build();
    await service.create(actor, create({ outcome: 'follow', result: 'ค้าง' }));
    expect(callLogs.create.mock.calls[0][0].data).toMatchObject({
      status: 'new',
      followUpAt: null,
      result: null,
    });
    expect(written().map(({ type }) => type)).toEqual(['created']);
  });
});

describe('ให้ทีมอื่นทำต่อ', () => {
  const ticket = {
    job: { work_type_id: 'sip' },
    message: 'รบกวนดูให้หน่อย',
  } as OpenTicketDto;

  it('บันทึกพร้อมเปิด Ticket: ปิดใบ ไม่ต้องลงผล และใช้สินค้าเดียวกัน', async () => {
    const { service, callLogs, tickets, notices, written } = build();
    await service.create(actor, create({ outcome: 'ticket', ticket }));
    expect(notices.happened).toHaveBeenCalledWith(actor, 'tk', 'created');
    expect(callLogs.create.mock.calls[0][0].data).toMatchObject({
      status: 'closed',
      result: null,
      workTypeId: 'sip',
    });
    expect(tickets.open).toHaveBeenCalledWith(
      actor,
      'TK-1',
      'draft',
      expect.objectContaining({ callLogId: 'cl', subject: 's' }),
      { prisma: 'tx' },
      { callLogNo: 'CL-1', message: 'รบกวนดูให้หน่อย' },
    );
    expect(written().map(({ type }) => type)).toEqual([
      'created',
      'ticket_opened',
    ]);
  });

  it('เปิดจากใบเดิม: ปิดใบและล้างวันติดตาม', async () => {
    const { service, callLogs, tickets, notices } = build();
    await service.openTicket(actor, 'cl', ticket);
    expect(notices.happened).toHaveBeenCalledWith(actor, 'tk', 'created');
    expect(callLogs.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'closed',
      followUpAt: null,
    });
    expect(tickets.open).toHaveBeenCalledTimes(1);
  });

  it('ไม่มีสิทธิ์เปิด Ticket หรือปิดไปแล้ว เปิดไม่ได้และไม่เสียเลข', async () => {
    const { service, numbers } = build();
    const viewer = { ...actor, permissions: [] } as Principal;
    for (const attempt of [
      () => service.create(viewer, create({ outcome: 'ticket', ticket })),
      () => service.openTicket(viewer, 'cl', ticket),
    ])
      await expect(attempt()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      build({ ...open, status: 'closed' }).service.openTicket(
        actor,
        'cl',
        ticket,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(numbers.ticket).not.toHaveBeenCalled();
    expect(numbers.callLogWithTicket).not.toHaveBeenCalled();
  });

  it('แก้ใบที่เปิด Ticket ต่อแล้ว ไม่บังคับผลลัพธ์', async () => {
    const { service, callLogs } = build({
      ...open,
      status: 'closed',
      ticket: { id: 'tk' },
    });
    await service.update(actor, 'cl', { reason: 'ผิด' } as UpdateCallLogDto);
    expect(callLogs.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('เปลี่ยน Call log', () => {
  const closed = { ...open, status: 'closed', result: 'เดิม' };

  it('ปิดต้องมีผลลัพธ์ และเขียนไทม์ไลน์ต่อจากลำดับล่าสุดพร้อม audit', async () => {
    const { service, written, audit } = build();
    await expect(service.close(actor, 'cl', {})).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await service.close(actor, 'cl', { result: 'จบ' });
    expect(written()).toEqual([
      expect.objectContaining({ type: 'closed', seq: 5, toStatus: 'closed' }),
    ]);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'coordination.call_log.closed' }),
      { prisma: 'tx' },
    );
  });

  it('มีคนเปลี่ยนไปก่อนตอบ 409 และไม่เขียนไทม์ไลน์', async () => {
    const { service, written } = build(open, { moved: 0 });
    await expect(
      service.close(actor, 'cl', { result: 'จบ' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(written()).toEqual([]);
  });

  it('แก้หลังปิดต้องมีเหตุผลและผลลัพธ์', async () => {
    const { service, written } = build(closed);
    const dto = {} as UpdateCallLogDto;
    await expect(service.update(actor, 'cl', dto)).rejects.toMatchObject({
      details: [{ field: 'reason' }],
    });
    await expect(
      service.update(actor, 'cl', { ...dto, reason: 'ผิด' }),
    ).rejects.toMatchObject({ details: [{ field: 'result' }] });
    await service.update(actor, 'cl', { ...dto, reason: 'ผิด', result: 'ผล' });
    expect(written()[0]).toMatchObject({
      type: 'updated',
      data: { reason: 'ผิด', changes: [{ field: 'subject' }] },
    });
  });

  it('เลื่อนวันติดตามแล้วเตือนใหม่ แม้ปิดแล้ว', async () => {
    const at = new Date('2026-12-30T02:00:00Z');
    const { service, callLogs } = build(closed);
    await service.setFollowUp(actor, 'cl', { follow_up_at: at });
    expect(callLogs.updateMany.mock.calls[0][0].data).toMatchObject({
      followUpAt: at,
      followUpNotifiedAt: null,
    });
  });

  it('ติดตามแล้วต่อท้ายผลเดิม และทำได้เฉพาะใบที่ปิดซึ่งตั้งวันไว้', async () => {
    const { service, callLogs } = build({ ...closed, followUpAt: new Date() });
    await service.followedUp(actor, 'cl', { note: 'โทรแล้ว' });
    expect(callLogs.updateMany.mock.calls[0][0].data).toMatchObject({
      result: 'เดิม\nโทรแล้ว',
      followUpAt: null,
    });
    await expect(
      build(closed).service.followedUp(actor, 'cl', { note: 'x' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('ใบที่ยกเลิกแล้วทำอะไรต่อไม่ได้ รวมถึงความเห็น', async () => {
    const { service, comments } = build({ ...open, status: 'cancelled' });
    const at = new Date();
    for (const attempt of [
      () => service.update(actor, 'cl', {} as UpdateCallLogDto),
      () => service.close(actor, 'cl', { result: 'x' }),
      () => service.cancel(actor, 'cl', { reason: 'x' }),
      () => service.setFollowUp(actor, 'cl', { follow_up_at: at }),
      () => service.comment(actor, 'cl', 'x'),
    ])
      await expect(attempt()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(comments.create).not.toHaveBeenCalled();
  });
});

describe('สิทธิ์บนใบ', () => {
  const reader = (row: object | null) =>
    new CallLogReader(
      { findFirst: () => Promise.resolve(row) } as never,
      {} as never,
      {} as never,
      {} as never,
    );
  const principal = {
    ...actor,
    ledUnitIds: [],
    scopedUnitIds: [],
    permissions: ['calllog.read', 'calllog.manage'],
  } as unknown as Principal;

  it('ไม่เห็นใบตอบ 404 เห็นแต่ไม่ใช่ผู้บันทึกตอบ 403', async () => {
    await expect(
      reader(null).requireOwn(principal, 'cl'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      reader({ ...open, ownerUserId: 'other' }).requireOwn(principal, 'cl'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // ใบที่ระบบสร้างและยังไม่มีคนรับ ยังไม่มีใครทำต่อได้
    await expect(
      reader({ ...open, ownerUserId: null }).requireOwn(principal, 'cl'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('เตือนวันติดตาม', () => {
  it('จองก่อนส่ง ใบที่คนอื่นจองไปแล้วไม่ส่งซ้ำ และมองล่วงหน้าตามกติกาของบริษัท บริษัทที่ปิดกติกาไม่เตือน', async () => {
    const now = new Date('2026-12-29T02:00:00Z');
    const due = (id: string) => ({
      id,
      companyId: 'osd',
      callLogNo: id,
      subject: 's',
      followUpAt: now,
      ownerUserId: 'me',
      customer: null,
      unlistedCustomerName: 'ร้าน',
    });
    const callLogs = {
      findMany: jest.fn((_args: { where: object }) =>
        Promise.resolve([due('a'), due('b')]),
      ),
      updateMany: jest
        .fn()
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValue({ count: 1 }),
    };
    const callLogFollowUp = jest.fn(() => Promise.resolve());
    const service = new CallLogFollowUpService(
      {
        findMany: () => Promise.resolve([{ id: 'osd' }, { id: 'off' }]),
      } as never,
      {
        of: (id: string) =>
          Promise.resolve({
            enabled: id !== 'off',
            params: { before_minutes: 15 },
          }),
      } as never,
      callLogs as never,
      { callLogFollowUp } as never,
      {} as never,
    );
    await expect(service.sweep(now)).resolves.toEqual({ reminded: 1 });
    expect(callLogs.findMany).toHaveBeenCalledTimes(1);
    expect(callLogs.findMany.mock.calls[0][0].where).toMatchObject({
      companyId: 'osd',
      status: { not: 'cancelled' },
      followUpAt: { lte: new Date('2026-12-29T02:15:00Z') },
    });
    expect(callLogFollowUp).toHaveBeenCalledTimes(1);
    expect(callLogFollowUp).toHaveBeenCalledWith(
      'me',
      'osd',
      expect.objectContaining({ id: 'b', customer: 'ร้าน' }),
    );
  });
});
