import { Injectable } from '@nestjs/common';
import {
  AppError,
  AuditWriter,
  auditActor,
  Principal,
  PrismaTransactionService,
  type TxOption,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { OrgUnitRepository } from '../access/org-unit.repository';
import { TicketTeamMemberRepository } from './ticket-team-member.repository';

interface Person {
  id: string;
  displayName: string;
}

export interface TicketTeam {
  id: string;
  code: string;
  name: string;
  head: Person | null;
  /** สมาชิกประจำจากผังองค์กร รวมหน่วยย่อยใต้ทีม. */
  members: Person[];
  /** สมาชิกเพิ่ม ใช้กับ Ticket เท่านั้น. */
  extraMembers: Person[];
  /** ส่ง Ticket ให้ไม่ได้: ไม่มีทั้งหัวหน้าและสมาชิก. */
  empty: boolean;
}

interface UnitRow {
  id: string;
  code: string;
  name: string;
  manager: (Person & { status: string }) | null;
  members: Person[];
  ticketMembers: { user: Person }[];
}

const PERSON = { id: true, displayName: true } as const;

/**
 * ทีมที่รับ Ticket ได้. ทีม หัวหน้า และสมาชิกประจำเป็นของผังองค์กร (D-08) แก้ที่นั่น;
 * ที่นี่เขียนได้เฉพาะสมาชิกเพิ่ม. คนที่ถูกปิดบัญชีหรือออกจากบริษัทไม่นับ แต่แถวไม่ถูกลบ.
 */
@Injectable()
export class TicketTeamsService {
  constructor(
    private readonly units: OrgUnitRepository,
    private readonly people: CompanyMemberRepository,
    private readonly members: TicketTeamMemberRepository,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
  ) {}

  async list(actor: Principal): Promise<TicketTeam[]> {
    return (await this.read(actor.activeCompanyId)).map(toTeam);
  }

  replaceMembers(
    actor: Principal,
    orgUnitId: string,
    userIds: readonly string[],
  ): Promise<TicketTeam> {
    const companyId = actor.activeCompanyId;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const [unit] = await this.read(companyId, orgUnitId, option);
      if (!unit) throw new AppError('NOT_FOUND', 'ไม่พบทีมที่ระบุ');

      const primary = new Set(unit.members.map(({ id }) => id));
      const already = userIds.filter((id) => primary.has(id));
      if (already.length) {
        throw new AppError(
          'CONFLICT',
          'บางคนเป็นสมาชิกประจำของทีมนี้อยู่แล้ว',
          already.map((id) => ({
            field: id,
            reason: 'already_primary_member',
          })),
        );
      }
      const active = await this.people.findActiveByIds(
        userIds,
        companyId,
        option,
      );
      if (active.length !== userIds.length) {
        const known = new Set(active.map((person) => person.id));
        throw new AppError(
          'VALIDATION_FAILED',
          'เลือกได้เฉพาะพนักงานที่ใช้งานอยู่ในบริษัทนี้',
          userIds
            .filter((id) => !known.has(id))
            .map((id) => ({ field: id, reason: 'not_a_member' })),
        );
      }

      const before = await this.members.idsInTeam(orgUnitId, companyId, option);
      // หน้าจอไม่แสดงคนที่ถูกปิดบัญชี จึงเอาออกได้เฉพาะคนที่ผู้ตั้งค่าเห็น
      const removeUserIds = unit.ticketMembers
        .map((row) => row.user.id)
        .filter((id) => !userIds.includes(id));
      await this.members.changeTeam(
        {
          orgUnitId,
          companyId,
          removeUserIds,
          userIds,
          createdBy: actor.userId,
        },
        option,
      );
      const after = await this.members.idsInTeam(orgUnitId, companyId, option);
      await this.audit.record(
        {
          eventType: 'coordination.team_members.updated',
          companyId,
          ...auditActor(actor),
          resourceType: 'org_unit',
          resourceId: orgUnitId,
          before: { extraMemberIds: before },
          after: { extraMemberIds: after },
        },
        option,
      );
      const [saved] = await this.read(companyId, orgUnitId, option);
      return toTeam(saved);
    });
  }

  private async read(
    companyId: string,
    id?: string,
    option?: TxOption,
  ): Promise<UnitRow[]> {
    const working = { status: 'ACTIVE' as const };
    const units = (await this.units.findMany(
      {
        where: { companyId, kind: 'TEAM', active: true, ...(id ? { id } : {}) },
        select: {
          id: true,
          code: true,
          name: true,
          manager: { select: { ...PERSON, status: true } },
          ticketMembers: {
            where: { user: { ...working, companies: { some: { companyId } } } },
            select: { user: { select: PERSON } },
            orderBy: { user: { displayName: 'asc' } },
          },
        },
        orderBy: { name: 'asc' },
      },
      option,
    )) as unknown as Omit<UnitRow, 'members'>[];

    // คนนั่งอยู่ที่หน่วยย่อยใต้ทีมก็เป็นคนของทีม เหมือนตอนแจ้งเตือน
    const under = await this.units.subtreesOf(units.map((unit) => unit.id));
    const inUnit = { companyId, orgUnitId: { in: [...under.values()].flat() } };
    const people = (await this.people.findMany(
      {
        where: { ...working, companies: { some: inUnit } },
        select: {
          ...PERSON,
          companies: { where: inUnit, select: { orgUnitId: true } },
        },
        orderBy: { displayName: 'asc' },
      },
      option,
    )) as unknown as (Person & { companies: { orgUnitId: string }[] })[];
    return units.map((unit) => ({
      ...unit,
      members: people
        .filter(({ companies }) =>
          companies.some(({ orgUnitId }) =>
            under.get(unit.id)?.includes(orgUnitId),
          ),
        )
        .map(({ id, displayName }) => ({ id, displayName })),
    }));
  }
}

function toTeam(unit: UnitRow): TicketTeam {
  const head =
    unit.manager?.status === 'ACTIVE'
      ? { id: unit.manager.id, displayName: unit.manager.displayName }
      : null;
  const { members } = unit;
  const primary = new Set(members.map((person) => person.id));
  // คนที่ถูกย้ายเข้ามาเป็นสมาชิกประจำทีหลัง ไม่ต้องนับสองครั้ง
  const extraMembers = unit.ticketMembers
    .map((row) => row.user)
    .filter((person) => !primary.has(person.id));
  return {
    id: unit.id,
    code: unit.code,
    name: unit.name,
    head,
    members,
    extraMembers,
    empty: !head && !members.length && !extraMembers.length,
  };
}
