import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Principal } from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { OrgUnitRepository } from '../access/org-unit.repository';
import {
  ticketNoticeRule,
  type TicketNotice,
  type TicketReminderRule,
} from '../notifications/coordination-notification-rules';
import { NotificationRulesService } from '../notifications/notification-rules.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TicketRepository } from './coordination.repositories';
import { holdersOf } from './permission-holders';
import { TicketAssigneesService } from './ticket-assignees.service';
import { durationText, type DueReminder } from './ticket-reminders';
import { TicketTeamMemberRepository } from './ticket-team-member.repository';

/** ใครได้รับ. */
type Party =
  /** ผู้รับ ถ้ายังไม่มีคนรับคือทุกคนในทีมที่ทำ Ticket ได้. */
  | 'receivers'
  /** ผู้รับ ถ้ายังไม่มีคนรับไม่ส่งใคร. */
  | 'assignee'
  /** ผู้รับ ถ้ายังไม่มีคนรับคือหัวหน้าทีม ทีมจึงไม่ได้การเตือนซ้ำทุกคน. */
  | 'holder'
  | 'opener'
  | 'assigneeHead'
  /** หัวหน้าระดับถัดจาก `assigneeHead` ("ผู้บริหารทีม" ใน Excel). */
  | 'assigneeUpperHead'
  | 'openerHead';

const HEADS: Party[] = ['assigneeHead', 'openerHead'];

/** ตารางที่ผู้ใช้อนุมัติ — docs/features/customer-coordination.md. */
const NOTICE_TO: Record<TicketNotice, readonly Party[]> = {
  created: ['receivers'],
  received: ['opener', ...HEADS],
  held: ['assignee', 'opener', ...HEADS],
  resumed: ['opener', ...HEADS],
  finished: ['opener', ...HEADS],
  reopened: ['assignee', ...HEADS],
  completed: ['opener', ...HEADS],
  cancelled: ['opener', 'assignee', ...HEADS],
  assigned: ['receivers'],
  commented: ['assignee', 'opener', ...HEADS],
  work_logged: ['assignee', 'opener'],
  returned: ['opener'],
  resubmitted: ['receivers'],
};

const REMINDER_TO: Record<TicketReminderRule, readonly Party[]> = {
  'ticket.unaccepted': ['receivers', 'assigneeHead'],
  'ticket.time_first': ['holder', 'assigneeHead'],
  'ticket.time_second': ['assigneeHead', 'assigneeUpperHead'],
  'ticket.time_third': ['holder', 'opener'],
  'ticket.on_hold': ['holder', 'opener'],
  'ticket.due': ['assigneeHead', 'assigneeUpperHead'],
  'ticket.overdue': ['holder', 'assigneeHead'],
  'ticket.overdue_head': ['assigneeHead', 'assigneeUpperHead'],
  'ticket.uncompleted': ['opener', 'openerHead'],
};

const FACTS = {
  id: true,
  companyId: true,
  ticketNo: true,
  subject: true,
  createdBy: true,
  assigneeUserId: true,
  assigneeOrgUnitId: true,
  unlistedCustomerName: true,
  customer: { select: { nameTh: true } },
  assignee: { select: { displayName: true } },
  assigneeUnit: { select: { name: true } },
  slaClock: { select: { dueAt: true } },
} satisfies Prisma.TicketSelect;
type Facts = Prisma.TicketGetPayload<{ select: typeof FACTS }>;

interface Person {
  id: string;
  displayName: string;
}

const NOTE_MAX = 300;

/** แจ้งเตือนของ Ticket: ใครได้รับ และข้อความพูดถึงใบไหน. */
@Injectable()
export class TicketNoticesService {
  private readonly logger = new Logger(TicketNoticesService.name);

  constructor(
    private readonly tickets: TicketRepository,
    private readonly teamMembers: TicketTeamMemberRepository,
    private readonly assignees: TicketAssigneesService,
    private readonly units: OrgUnitRepository,
    private readonly people: CompanyMemberRepository,
    private readonly rules: NotificationRulesService,
    private readonly notifications: NotificationsService,
  ) {}

  /** หลัง transaction สำเร็จแล้วเท่านั้น. ส่งไม่ได้ไม่ทำให้งานที่บันทึกแล้วล้ม. */
  async happened(
    actor: Principal,
    ticketId: string,
    notice: TicketNotice,
    note?: string | null,
  ): Promise<void> {
    try {
      const companyId = actor.activeCompanyId;
      const rule = await this.rules.of(companyId, ticketNoticeRule(notice));
      if (!rule.enabled) return;
      const ticket = await this.facts(ticketId, companyId);
      const people = await this.resolve(ticket, NOTICE_TO[notice]);
      await this.notifications.ticketNotice(
        people.map(({ id }) => id).filter((id) => id !== actor.userId),
        companyId,
        ticketId,
        notice,
        {
          ...(await this.values(ticket)),
          actor_name: actor.displayName,
          note: note ? `: ${shorten(note)}` : '',
        },
      );
    } catch (error) {
      this.logger.error(
        `Ticket ${ticketId} ${notice} notice failed`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /** ผู้ที่จะได้การเตือนนี้. ว่าง = ยังไม่มีหัวหน้าในผัง ไม่มีใครให้ส่ง. */
  async reminderRecipients(
    ticketId: string,
    companyId: string,
    code: TicketReminderRule,
  ): Promise<Person[]> {
    const ticket = await this.facts(ticketId, companyId);
    return this.resolve(ticket, REMINDER_TO[code]);
  }

  async remind(
    ticketId: string,
    companyId: string,
    { event, waitedMs, percent }: DueReminder,
    people: readonly Person[],
  ): Promise<void> {
    const ticket = await this.facts(ticketId, companyId);
    await this.notifications.ticketNotice(
      people.map(({ id }) => id),
      companyId,
      ticketId,
      event,
      {
        ...(await this.values(ticket)),
        waited: waitedMs === undefined ? '' : durationText(waitedMs),
        percent: percent === undefined ? '' : String(percent),
      },
    );
  }

  private async facts(id: string, companyId: string): Promise<Facts> {
    return (await this.tickets.findFirst({
      where: { id, companyId },
      select: FACTS,
    })) as unknown as Facts;
  }

  private async values(ticket: Facts): Promise<Record<string, string>> {
    const openers = await this.people.displayNamesOf(
      [ticket.createdBy],
      ticket.companyId,
    );
    return {
      ticket_no: ticket.ticketNo,
      subject: ticket.subject,
      customer_name:
        ticket.customer?.nameTh ??
        ticket.unlistedCustomerName ??
        'ไม่ระบุลูกค้า',
      opener_name: openers.get(ticket.createdBy) ?? 'ผู้เปิด',
      assignee_name:
        ticket.assignee?.displayName ?? ticket.assigneeUnit?.name ?? 'ทีม',
      due: ticket.slaClock
        ? ` · ครบกำหนด ${dateTime(ticket.slaClock.dueAt)} น.`
        : '',
    };
  }

  /** คนที่เปิดอ่าน Ticket ได้ คนละหนึ่งครั้ง. */
  private async resolve(
    ticket: Facts,
    parties: readonly Party[],
  ): Promise<Person[]> {
    const { companyId, createdBy, assigneeUserId } = ticket;
    const [head, upperHead] = parties.some((party) =>
      ['holder', 'assigneeHead', 'assigneeUpperHead'].includes(party),
    )
      ? await this.headsOf(
          ticket.assigneeOrgUnitId ??
            (assigneeUserId &&
              (await this.people.orgUnitIdOf(assigneeUserId, companyId))),
          assigneeUserId,
          companyId,
        )
      : [];

    const idsOf = async (party: Party): Promise<(string | undefined)[]> => {
      switch (party) {
        case 'receivers':
          return assigneeUserId ? [assigneeUserId] : this.team(ticket);
        case 'assignee':
          return assigneeUserId ? [assigneeUserId] : [];
        case 'holder':
          if (assigneeUserId) return [assigneeUserId];
          return head ? [head] : this.team(ticket);
        case 'opener':
          return [createdBy];
        case 'assigneeHead':
          return [head];
        case 'assigneeUpperHead':
          return [upperHead];
        case 'openerHead':
          return (
            await this.headsOf(
              await this.people.orgUnitIdOf(createdBy, companyId),
              createdBy,
              companyId,
            )
          ).slice(0, 1);
      }
    };
    const ids = (await Promise.all(parties.map(idsOf)))
      .flat()
      .filter((id): id is string => Boolean(id));
    return await this.people.findMany({
      where: {
        id: { in: [...new Set(ids)] },
        ...holdersOf(companyId, 'ticket.read'),
      },
      select: { id: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
  }

  /** หัวหน้าไล่ขึ้นจากหน่วยนี้ ไม่นับตัวเอง. */
  private async headsOf(
    unitId: string | null,
    self: string | null,
    companyId: string,
  ): Promise<string[]> {
    if (!unitId) return [];
    const heads = await this.managersOf(
      await this.units.ancestorIdsOf(unitId),
      companyId,
    );
    return [...new Set(heads)].filter((id) => id !== self);
  }

  /** หัวหน้าของแต่ละหน่วยตามลำดับที่ให้มา ข้ามหน่วยที่ไม่มีหัวหน้าหรือหัวหน้าถูกปิดบัญชี. */
  private async managersOf(
    unitIds: readonly string[],
    companyId: string,
  ): Promise<string[]> {
    const units = (await this.units.findMany({
      where: {
        companyId,
        id: { in: [...unitIds] },
        manager: { status: 'ACTIVE' },
      },
      select: { id: true, managerUserId: true },
    })) as unknown as { id: string; managerUserId: string | null }[];
    const headOf = new Map(units.map((unit) => [unit.id, unit.managerUserId]));
    return unitIds
      .map((id) => headOf.get(id))
      .filter((id): id is string => Boolean(id));
  }

  /** หัวหน้า สมาชิกประจำรวมหน่วยย่อย และสมาชิกเพิ่ม เฉพาะคนที่มี `ticket.work`. */
  private async team({
    assigneeOrgUnitId: unitId,
    companyId,
  }: Facts): Promise<string[]> {
    if (!unitId) return [];
    const [heads, units, extra] = await Promise.all([
      this.managersOf([unitId], companyId),
      this.units.descendantIdsOf(unitId),
      this.teamMembers.idsInTeam(unitId, companyId),
    ]);
    const members = await this.people.idsInUnits([unitId, ...units], companyId);
    return this.assignees.workersAmong(companyId, [
      ...new Set([...heads, ...members, ...extra]),
    ]);
  }
}

const shorten = (text: string) =>
  text.length > NOTE_MAX ? `${text.slice(0, NOTE_MAX)}…` : text;

const dateTime = (at: Date) =>
  at.toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
