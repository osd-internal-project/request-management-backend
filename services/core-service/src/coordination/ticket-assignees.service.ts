import { Injectable } from '@nestjs/common';
import { AppError, Principal } from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { TicketTeamsService } from './ticket-teams.service';
import type { TicketAssigneeDto } from './tickets.dto';

export interface Assignee {
  assigneeUserId: string | null;
  assigneeOrgUnitId: string | null;
  /** ชื่อคนหรือทีม. */
  name: string;
}

interface PersonRow {
  id: string;
  displayName: string;
  companies: { orgUnit: { id: string; name: string } | null }[];
}

const refused = (message: string, reason: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field: 'assignee', reason }]);

/** คนและทีมที่รับ Ticket ได้: คนที่มี `ticket.work` และทีมที่มีคน. */
@Injectable()
export class TicketAssigneesService {
  constructor(
    private readonly people: CompanyMemberRepository,
    private readonly teams: TicketTeamsService,
  ) {}

  async choices(actor: Principal) {
    const [people, teams] = await Promise.all([
      this.workers(actor.activeCompanyId),
      this.teams.list(actor),
    ]);
    return {
      people: people.map((person) => ({
        id: person.id,
        name: person.displayName,
        teamName: person.companies[0]?.orgUnit?.name ?? null,
      })),
      teams: teams.map(({ id, name, empty }) => ({ id, name, empty })),
    };
  }

  /** ส่งให้คน: ทีมบนใบคือหน่วยประจำของคนนั้น. */
  async resolve(actor: Principal, dto: TicketAssigneeDto): Promise<Assignee> {
    if (Boolean(dto.user_id) === Boolean(dto.org_unit_id))
      throw refused('เลือกคนหรือทีม', 'required');
    if (dto.user_id) {
      const [person] = await this.workers(actor.activeCompanyId, [dto.user_id]);
      if (!person) throw refused('คนนี้รับ Ticket ไม่ได้', 'cannot_work');
      return {
        assigneeUserId: person.id,
        assigneeOrgUnitId: person.companies[0]?.orgUnit?.id ?? null,
        name: person.displayName,
      };
    }
    const team = (await this.teams.list(actor)).find(
      ({ id }) => id === dto.org_unit_id,
    );
    if (!team) throw refused('เลือกทีมจากรายการ', 'unknown');
    if (team.empty) throw refused('ทีมนี้ยังไม่มีคน', 'team_empty');
    return {
      assigneeUserId: null,
      assigneeOrgUnitId: team.id,
      name: team.name,
    };
  }

  /** เฉพาะคนที่รับ Ticket ได้. */
  async workersAmong(
    companyId: string,
    ids: readonly string[],
  ): Promise<string[]> {
    return (await this.workers(companyId, ids)).map(({ id }) => id);
  }

  private async workers(
    companyId: string,
    ids?: readonly string[],
  ): Promise<PersonRow[]> {
    return (await this.people.findMany({
      where: {
        ...(ids ? { id: { in: [...ids] } } : {}),
        status: 'ACTIVE',
        companies: { some: { companyId } },
        roles: {
          some: {
            companyId,
            role: {
              active: true,
              permissions: { some: { permissionCode: 'ticket.work' } },
            },
          },
        },
      },
      orderBy: { displayName: 'asc' },
      select: {
        id: true,
        displayName: true,
        companies: {
          where: { companyId },
          select: { orgUnit: { select: { id: true, name: true } } },
        },
      },
    })) as unknown as PersonRow[];
  }
}
