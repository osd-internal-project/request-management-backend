import { Injectable } from '@nestjs/common';
import {
  hasPermission,
  Principal,
  ticketAccessSubject,
  visibleTicketsWhere,
  type AccessWhere,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import type { TicketActor } from './ticket-rules';
import { TicketTeamMemberRepository } from './ticket-team-member.repository';

/**
 * `where` ของ Ticket ที่คนนี้เห็น — ทุกรายการ ทุกหน้ารายละเอียด และทุกตัวเลขต้องผ่านที่นี่.
 * อยู่ในฝั่ง core เพราะสมาชิกเพิ่มของทีมเก็บในตารางของโมดูลนี้ ไม่ได้อยู่บน principal.
 */
@Injectable()
export class TicketAccessService {
  constructor(
    private readonly members: TicketTeamMemberRepository,
    private readonly people: CompanyMemberRepository,
  ) {}

  async visibleWhere(actor: Principal): Promise<AccessWhere> {
    const [extraTeams, ledUserIds] = hasPermission(actor, 'ticket.read.all')
      ? [[], []]
      : await Promise.all([
          this.extraTeams(actor),
          this.people.idsInUnits(actor.ledUnitIds, actor.activeCompanyId),
        ]);

    return visibleTicketsWhere(
      ticketAccessSubject(actor, extraTeams, ledUserIds),
    );
  }

  /** ทีมที่คนนี้อยู่ ทั้งสมาชิกประจำและสมาชิกเพิ่ม. */
  async teamIds(actor: Principal): Promise<string[]> {
    return [...(actor.memberUnitIds ?? []), ...(await this.extraTeams(actor))];
  }

  /** ข้อมูลของคนนี้ที่ `actionsFor` ใช้ตัดสิน. */
  async actor(actor: Principal): Promise<TicketActor> {
    return {
      userId: actor.userId,
      permissions: actor.permissions,
      ledUnitIds: actor.ledUnitIds,
      teamIds: await this.teamIds(actor),
    };
  }

  private extraTeams(actor: Principal): Promise<string[]> {
    return this.members.teamIdsOf(actor.userId, actor.activeCompanyId);
  }
}
