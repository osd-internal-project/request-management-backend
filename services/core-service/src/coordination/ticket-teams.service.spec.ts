import type { Principal } from '@request-management/share';
import { TicketTeamsService } from './ticket-teams.service';

const actor = { userId: 'admin', activeCompanyId: 'osd' } as Principal;
const person = (id: string) => ({ id, displayName: id });
const user = (id: string) => ({ user: person(id) });

function build(unit: object | null, active: string[] = []) {
  const units = {
    findMany: jest.fn(() => Promise.resolve(unit ? [unit] : [])),
  };
  const members = {
    idsInTeam: jest.fn(() => Promise.resolve(['old', 'suspended'])),
    changeTeam: jest.fn(() => Promise.resolve()),
  };
  const audit = { record: jest.fn(() => Promise.resolve()) };
  const service = new TicketTeamsService(
    units as never,
    {
      findActiveByIds: (ids: string[]) =>
        Promise.resolve(ids.filter((id) => active.includes(id)).map(person)),
    } as never,
    members as never,
    audit as never,
    { execute: (work: (tx: string) => unknown) => work('tx') } as never,
  );
  return { service, units, members, audit };
}

const noc = {
  id: 'noc',
  code: 'NOC',
  name: 'NOC',
  manager: null,
  companyMembers: [user('primary')],
  ticketMembers: [user('old')],
};

describe('ทีมของ Ticket', () => {
  it('แสดงเฉพาะหน่วยชนิดทีมที่เปิดใช้ในบริษัทที่ใช้งานอยู่', async () => {
    const { service, units } = build(noc);
    await expect(service.list(actor)).resolves.toEqual([
      expect.objectContaining({
        members: [person('primary')],
        extraMembers: [person('old')],
        empty: false,
      }),
    ]);
    expect(units.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: 'osd', kind: 'TEAM', active: true },
      }),
      undefined,
    );
  });

  it('ทีมว่างเมื่อไม่มีทั้งหัวหน้าที่ใช้งานอยู่และสมาชิก', async () => {
    const { service } = build({
      ...noc,
      manager: { ...person('boss'), status: 'SUSPENDED' },
      companyMembers: [],
      ticketMembers: [],
    });
    await expect(service.list(actor)).resolves.toMatchObject([
      { head: null, empty: true },
    ]);
  });

  it('เอาออกเฉพาะคนที่เห็นบนหน้าจอ แถวของคนที่ถูกปิดบัญชียังอยู่', async () => {
    const { service, members, audit } = build(noc, ['new']);
    await service.replaceMembers(actor, 'noc', ['new']);
    expect(members.changeTeam).toHaveBeenCalledWith(
      {
        orgUnitId: 'noc',
        companyId: 'osd',
        removeUserIds: ['old'],
        userIds: ['new'],
        createdBy: 'admin',
      },
      { prisma: 'tx' },
    );
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['CONFLICT', 'already_primary_member', noc, 'primary'],
    ['VALIDATION_FAILED', 'not_a_member', noc, 'stranger'],
  ])('ไม่รับ: %s %s', async (code, reason, unit, id) => {
    const { service, members } = build(unit, ['primary']);
    await expect(
      service.replaceMembers(actor, 'noc', [id]),
    ).rejects.toMatchObject({ code, details: [{ field: id, reason }] });
    expect(members.changeTeam).not.toHaveBeenCalled();
  });

  it('ทีมของบริษัทอื่นหรือที่ปิดใช้ตอบว่าไม่พบ', async () => {
    await expect(
      build(null).service.replaceMembers(actor, 'x', []),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
