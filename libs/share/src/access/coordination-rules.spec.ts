import {
  callLogAccessSubject,
  ticketAccessSubject,
  visibleCallLogsWhere,
  visibleTicketsWhere,
} from './coordination-rules';
import type { Permission } from '../policy/permissions';

const me = {
  userId: 'me',
  activeCompanyId: 'osd',
  ledUnitIds: [] as string[],
  scopedUnitIds: [] as string[],
  permissions: ['calllog.read', 'ticket.read'] as Permission[],
};

const callLogs = (principal: Partial<typeof me> & object = {}) =>
  visibleCallLogsWhere(callLogAccessSubject({ ...me, ...principal }));
const tickets = (
  principal: object = {},
  extraTeams: string[] = [],
  ledUsers: string[] = [],
) =>
  visibleTicketsWhere(
    ticketAccessSubject({ ...me, ...principal }, extraTeams, ledUsers),
  );

/** หนึ่ง test ต่อหนึ่งแถวของตาราง "ใครเห็นอะไร" ที่ผู้ใช้อนุมัติ. */
describe('Call log — ใครเห็นใบไหน', () => {
  it('มีเจ้าของ: เจ้าของเห็น และใบที่ยังไม่มีคนรับทุกคนในเมนูเห็น', () => {
    expect(callLogs()).toEqual({
      companyId: 'osd',
      OR: [{ ownerUserId: 'me' }, { ownerUserId: null }],
    });
  });

  it('มีเจ้าของ: หัวหน้าเห็นของคนในหน่วยที่ดูแล', () => {
    expect(callLogs({ ledUnitIds: ['crm-team'] }).OR).toContainEqual({
      ownerOrgUnitId: { in: ['crm-team'] },
    });
  });

  it('calllog.read.all เห็นทั้งบริษัท แต่ไม่ข้ามบริษัท', () => {
    expect(callLogs({ permissions: ['calllog.read.all'] })).toEqual({
      companyId: 'osd',
    });
  });

  it('สิทธิ์เห็น Ticket ทั้งบริษัทไม่เปิด Call log ทั้งบริษัท', () => {
    expect(callLogs({ permissions: ['ticket.read.all'] })).toHaveProperty('OR');
  });
});

describe('Ticket — ใครเห็นใบไหน', () => {
  it('มีผู้รับ: ผู้รับและผู้สร้างเห็น คนอื่นไม่มีกิ่งอื่นให้เข้า', () => {
    expect(tickets()).toEqual({
      companyId: 'osd',
      OR: [{ assigneeUserId: 'me' }, { createdBy: 'me' }],
    });
  });

  it('มีผู้รับ: หัวหน้าของทีมบนใบ และหัวหน้าของตัวผู้รับเห็น', () => {
    const { OR } = tickets({ ledUnitIds: ['noc'] });
    expect(OR).toContainEqual({ assigneeOrgUnitId: { in: ['noc'] } });
    expect(OR).toContainEqual({
      assignee: { companies: { some: { orgUnitId: { in: ['noc'] } } } },
    });
  });

  it('หัวหน้าของผู้สร้างเห็น เพราะได้สำเนาแจ้งเตือน', () => {
    expect(tickets({ ledUnitIds: ['crm'] }, [], ['staff']).OR).toContainEqual({
      createdBy: { in: ['staff'] },
    });
  });

  it('ส่งให้ทีมและยังไม่มีคนรับ: สมาชิกประจำและสมาชิกเพิ่มเห็น เฉพาะตอนยังไม่มีคนรับ', () => {
    expect(
      tickets({ memberUnitIds: ['noc', 'ops'] }, ['voice', 'noc']).OR,
    ).toContainEqual({
      assigneeUserId: null,
      assigneeOrgUnitId: { in: ['noc', 'ops', 'voice'] },
    });
  });

  it('ticket.read.all เห็นทั้งบริษัท แต่ไม่ข้ามบริษัท', () => {
    expect(tickets({ permissions: ['ticket.read.all'] })).toEqual({
      companyId: 'osd',
    });
  });
});
