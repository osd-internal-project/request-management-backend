import type { Principal } from '@request-management/share';
import { TicketAccessService } from './ticket-access.service';

function actor(permissions: string[] = ['ticket.read']): Principal {
  return {
    userId: 'me',
    activeCompanyId: 'osd',
    ledUnitIds: [],
    levelUnitIds: [],
    memberUnitIds: ['home'],
    scopedUnitIds: [],
    scopedUserIds: [],
    permissions,
  } as unknown as Principal;
}

describe('TicketAccessService', () => {
  it('อ่านทีมของสมาชิกเพิ่มในบริษัทที่ใช้งานอยู่ แล้วรวมกับทีมประจำ', async () => {
    const teamIdsOf = jest.fn(() => Promise.resolve(['extra']));
    const service = new TicketAccessService({ teamIdsOf } as never);

    await expect(service.visibleWhere(actor())).resolves.toEqual({
      companyId: 'osd',
      OR: [
        { assigneeUserId: 'me' },
        { createdBy: 'me' },
        {
          assigneeUserId: null,
          assigneeOrgUnitId: { in: ['home', 'extra'] },
        },
      ],
    });
    expect(teamIdsOf).toHaveBeenCalledWith('me', 'osd');
  });

  it('ผู้เห็นทั้งบริษัทไม่ต้องอ่านทีม', async () => {
    const teamIdsOf = jest.fn();
    const service = new TicketAccessService({ teamIdsOf } as never);

    await expect(
      service.visibleWhere(actor(['ticket.read', 'ticket.read.all'])),
    ).resolves.toEqual({ companyId: 'osd' });
    expect(teamIdsOf).not.toHaveBeenCalled();
  });
});
