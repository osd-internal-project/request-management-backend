import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  callLogAccessSubject,
  hasPermission,
  Principal,
  visibleCallLogsWhere,
  type TxOption,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { FileRegistry } from '../files/file-registry.service';
import type { WorkingCalendar } from '../sla/business-hours';
import { ServiceCalendarRepository } from '../support/support.repositories';
import { ContactReader, CUSTOMER } from './contact-reader.service';
import {
  CallLogRepository,
  TicketRepository,
} from './coordination.repositories';
import { TicketAccessService } from './ticket-access.service';
import { clockView, workingCalendar } from './ticket-clock';
import {
  actionsFor,
  allowedFrom,
  CLOSED_STATUSES,
  type TicketAction,
  type TicketFacts,
  type TicketStatus,
} from './ticket-rules';

const NAME = { select: { id: true, name: true } } as const;

const DETAIL = {
  customer: CUSTOMER,
  jobType: NAME,
  workType: NAME,
  symptom: NAME,
  priority: NAME,
  channel: NAME,
  subStatus: NAME,
  cause: NAME,
  solutionType: NAME,
  assigneeUnit: NAME,
  slaClock: true,
  callLog: { select: { id: true, callLogNo: true } },
  refTicket: {
    select: { id: true, ticketNo: true, subject: true, status: true },
  },
} satisfies Prisma.TicketInclude;

export type TicketRow = Prisma.TicketGetPayload<{ include: typeof DETAIL }>;

const HISTORY = {
  events: { orderBy: { seq: 'asc' } },
  comments: { orderBy: { createdAt: 'asc' } },
  attachments: { where: { removedAt: null }, orderBy: { uploadedAt: 'asc' } },
  workLogs: { include: { type: NAME }, orderBy: { startedAt: 'asc' } },
} satisfies Prisma.TicketSelect;
type HistoryRow = Prisma.TicketGetPayload<{ select: typeof HISTORY }>;

export const staleTicket = () =>
  new AppError('CONFLICT', 'Ticket เปลี่ยนไปแล้ว โหลดหน้าใหม่แล้วลองอีกครั้ง', [
    { field: 'status', reason: 'stale' },
  ]);

/** อ่าน Ticket หนึ่งใบ — ทุกเส้นทางผ่าน `require` จึงเห็นเฉพาะใบที่มีสิทธิ์. */
@Injectable()
export class TicketReader {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly callLogs: CallLogRepository,
    private readonly calendars: ServiceCalendarRepository,
    private readonly people: CompanyMemberRepository,
    private readonly access: TicketAccessService,
    private readonly contacts: ContactReader,
    private readonly files: FileRegistry,
  ) {}

  /** ไม่มีหรือไม่มีสิทธิ์เห็นตอบ 404 เหมือนกัน (SCOPE-03). */
  async require(
    actor: Principal,
    id: string,
    option?: TxOption,
  ): Promise<TicketRow> {
    const row = await this.find(actor, { id }, option);
    if (!row) throw new AppError('NOT_FOUND', 'ไม่พบ Ticket ที่ระบุ');
    return row;
  }

  /** 409 เมื่อสถานะนี้ทำไม่ได้ 403 เมื่อทำได้แต่ไม่ใช่คนนี้. */
  async requireAction(
    actor: Principal,
    id: string,
    action: TicketAction,
  ): Promise<TicketRow> {
    const row = await this.require(actor, id);
    if (!allowedFrom(action, row.status as TicketStatus)) throw staleTicket();
    if (!(await this.actions(actor, row)).includes(action))
      throw new AppError(
        'FORBIDDEN',
        'คุณไม่มีสิทธิ์ทำขั้นตอนนี้กับ Ticket นี้',
      );
    return row;
  }

  async actions(actor: Principal, row: TicketRow): Promise<TicketAction[]> {
    const facts: TicketFacts = {
      status: row.status as TicketStatus,
      createdBy: row.createdBy,
      assigneeUserId: row.assigneeUserId,
      assigneeOrgUnitId: row.assigneeOrgUnitId,
      assigneeUnitId: row.assigneeUserId
        ? await this.people.orgUnitIdOf(row.assigneeUserId, row.companyId)
        : null,
    };
    return actionsFor(facts, await this.access.actor(actor));
  }

  async calendar(companyId: string): Promise<WorkingCalendar> {
    return workingCalendar(
      await this.calendars.findUnique({
        where: { companyId },
      }),
    );
  }

  /** ค่าที่คนอ่านของทุกช่องในส่วน "งาน" ใช้เทียบก่อนและหลังแก้. */
  async facts(row: TicketRow, option?: TxOption) {
    return {
      ...(await this.contacts.facts(row, option)),
      channel: row.channel?.name ?? null,
      requested_at: row.requestedAt.toISOString(),
      appointment_at: row.appointmentAt?.toISOString() ?? null,
      ref_ticket: row.refTicket?.ticketNo ?? null,
      onsite_contact: row.onsiteContact,
      subject: row.subject,
      request_type: row.requestType,
      job_type: row.jobType.name,
      work_type: row.workType.name,
      symptom: row.symptom?.name ?? null,
      priority: row.priority.name,
      due_at: row.slaClock?.dueAt.toISOString() ?? null,
      detail: row.detail,
    };
  }

  async detail(actor: Principal, id: string) {
    return this.view(actor, await this.require(actor, id));
  }

  /** หลังส่งต่อให้คนอื่น คนที่กดอาจไม่มีสิทธิ์เห็นใบนี้แล้ว. */
  async detailIfVisible(actor: Principal, id: string) {
    const row = await this.find(actor, { id });
    return row && this.view(actor, row);
  }

  /** ผลของ Ticket ที่เปิดจาก Call log นี้. ผู้ที่เห็นแต่ Call log ได้แค่เลขกับสถานะ. */
  async ofCallLog(actor: Principal, companyId: string, callLogId: string) {
    const [row, brief] = await Promise.all([
      hasPermission(actor, 'ticket.read')
        ? this.find(actor, { callLogId })
        : null,
      this.tickets.findFirst({
        where: { callLogId, companyId },
        select: { id: true, ticketNo: true, status: true },
      }) as Promise<{ id: string; ticketNo: string; status: string } | null>,
    ]);
    if (!brief) return null;
    const base = { ticketNo: brief.ticketNo, status: brief.status };
    if (!row) return { ...base, id: null };

    const { attachments } = await this.history(row);
    const [people, files] = await Promise.all([
      this.contacts.peopleOf([row.assigneeUserId]),
      this.files.numbered(
        row.companyId,
        attachments.filter((file) => file.purpose !== 'request'),
      ),
    ]);
    return {
      ...base,
      id: row.id,
      assigneeName:
        (row.assigneeUserId && people.get(row.assigneeUserId)?.displayName) ||
        null,
      teamName: row.assigneeUnit?.name ?? null,
      report: reportOf(row),
      files: files
        .filter((file) => !file.workLogId)
        .map((file) => ({
          id: file.id,
          purpose: file.purpose,
          fileName: file.fileName,
          fileNo: file.fileNo,
        })),
    };
  }

  private async find(
    actor: Principal,
    where: Prisma.TicketWhereInput,
    option?: TxOption,
  ): Promise<TicketRow | null> {
    const visible = await this.access.visibleWhere(actor);
    return (await this.tickets.findFirst(
      { where: { ...where, AND: [visible] }, include: DETAIL },
      option,
    )) as TicketRow | null;
  }

  private async history(row: TicketRow): Promise<HistoryRow> {
    return (await this.tickets.findFirst({
      where: { id: row.id, companyId: row.companyId },
      select: HISTORY,
    })) as unknown as HistoryRow;
  }

  private async view(actor: Principal, row: TicketRow) {
    const { events, comments, attachments, workLogs } = await this.history(row);
    const status = row.status as TicketStatus;
    const closed = CLOSED_STATUSES.includes(status);
    const [actions, contact, people, files, calendar, callLogId, refTicketId] =
      await Promise.all([
        this.actions(actor, row),
        this.contacts.view(actor, row),
        this.contacts.peopleOf([
          row.createdBy,
          row.assigneeUserId,
          row.saleUserId,
          ...events.map((event) => event.actorId),
          ...comments.map((comment) => comment.authorId),
          ...workLogs.map((log) => log.userId),
        ]),
        this.files.numbered(row.companyId, attachments),
        this.calendar(row.companyId),
        this.visibleCallLogId(actor, row),
        this.visibleRefId(actor, row),
      ]);
    const nameOf = (userId: string | null) =>
      (userId && people.get(userId)?.displayName) || null;
    const filesOf = (keep: (file: (typeof files)[number]) => boolean) =>
      files.filter(keep).map((file) => ({
        id: file.id,
        fileName: file.fileName,
        fileNo: file.fileNo,
        sizeBytes: file.sizeBytes,
        uploadedAt: file.uploadedAt,
        canRemove: !closed && file.uploadedById === actor.userId,
      }));

    return {
      id: row.id,
      ticketNo: row.ticketNo,
      status,
      subStatus: row.subStatus,
      subject: row.subject,
      detail: row.detail,
      requestType: row.requestType,
      jobType: row.jobType,
      workType: row.workType,
      symptom: row.symptom,
      priority: row.priority,
      channel: row.channel,
      requestedAt: row.requestedAt,
      appointmentAt: row.appointmentAt,
      onsiteContact: row.onsiteContact,
      createdAt: row.createdAt,
      receivedAt: row.receivedAt,
      finishedAt: row.finishedAt,
      completedAt: row.completedAt,
      /** `null` = งานนี้ยังไม่ได้ตั้งเวลา. */
      sla: row.slaClock && clockView(row.slaClock, calendar),
      /** `id` เป็น null = ผู้ดูไม่มีสิทธิ์เปิดใบนั้น. */
      callLog: row.callLog && {
        id: callLogId,
        callLogNo: row.callLog.callLogNo,
      },
      refTicket: row.refTicket && {
        id: refTicketId,
        ticketNo: row.refTicket.ticketNo,
      },
      /** ค่าเดิมในฟอร์มแก้ไข. */
      refTicketId: row.refTicketId,
      opener: people.get(row.createdBy) ?? null,
      assignee: (row.assigneeUserId && people.get(row.assigneeUserId)) || null,
      team: row.assigneeUnit,
      saleName: nameOf(row.saleUserId),
      ...contact,
      report: reportOf(row),
      returned:
        status === 'returned'
          ? {
              reason: row.returnReason,
              by: nameOf(
                events.filter((event) => event.type === 'returned').at(-1)
                  ?.actorId ?? null,
              ),
            }
          : null,
      cancelReason: row.cancelReason,
      requestFiles: filesOf((file) => file.purpose === 'request'),
      resultFiles: filesOf(
        (file) => file.purpose === 'result' && !file.workLogId,
      ),
      closingFiles: filesOf((file) => file.purpose === 'closing'),
      workLogs: workLogs.map((log) => ({
        id: log.id,
        type: log.type,
        startedAt: log.startedAt,
        endedAt: log.endedAt,
        minutes: log.minutes,
        note: log.note,
        userName: nameOf(log.userId),
        files: filesOf((file) => file.workLogId === log.id),
        canEdit: actions.includes('report') && log.userId === actor.userId,
      })),
      comments: comments.map((comment) => ({
        id: comment.id,
        author: nameOf(comment.authorId),
        body: comment.body,
        createdAt: comment.createdAt,
      })),
      events: events.map((event) => ({
        id: event.id,
        type: event.type,
        actor: nameOf(event.actorId) ?? event.actorLabel,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        data: event.data,
        createdAt: event.createdAt,
      })),
      actions,
      canComment: !closed,
    };
  }

  private async visibleCallLogId(actor: Principal, row: TicketRow) {
    if (!row.callLogId || !hasPermission(actor, 'calllog.read')) return null;
    const seen = await this.callLogs.count({
      where: {
        id: row.callLogId,
        AND: [visibleCallLogsWhere(callLogAccessSubject(actor))],
      },
    });
    return seen ? row.callLogId : null;
  }

  private async visibleRefId(actor: Principal, row: TicketRow) {
    if (!row.refTicketId) return null;
    const seen = await this.tickets.count({
      where: {
        id: row.refTicketId,
        AND: [await this.access.visibleWhere(actor)],
      },
    });
    return seen ? row.refTicketId : null;
  }
}

const reportOf = (row: TicketRow) => ({
  cause: row.cause,
  problem: row.problem,
  solutionType: row.solutionType,
  solution: row.solution,
  result: row.result,
  workHours: row.workHours === null ? null : Number(row.workHours),
  summary: row.summary,
});
