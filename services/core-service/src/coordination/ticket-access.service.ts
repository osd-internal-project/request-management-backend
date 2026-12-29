import { Injectable } from '@nestjs/common';
import {
  hasPermission,
  Principal,
  ticketAccessSubject,
  visibleTicketsWhere,
  type AccessWhere,
} from '@request-management/share';
import { TicketTeamMemberRepository } from './ticket-team-member.repository';

/**
 * `where` ของ Ticket ที่คนนี้เห็น — ทุกรายการ ทุกหน้ารายละเอียด และทุกตัวเลขต้องผ่านที่นี่.
 * อยู่ในฝั่ง core เพราะสมาชิกเพิ่มของทีมเก็บในตารางของโมดูลนี้ ไม่ได้อยู่บน principal.
 */
@Injectable()
export class TicketAccessService {
  constructor(private readonly members: TicketTeamMemberRepository) {}

  async visibleWhere(actor: Principal): Promise<AccessWhere> {
    const extraTeams = hasPermission(actor, 'ticket.read.all')
      ? []
      : await this.members.teamIdsOf(actor.userId, actor.activeCompanyId);

    return visibleTicketsWhere(ticketAccessSubject(actor, extraTeams));
  }
}
