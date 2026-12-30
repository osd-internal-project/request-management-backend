import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  paginated,
  Principal,
  PrismaTransactionService,
  toSkipTake,
} from '@request-management/share';
import type { TicketNotice } from '../notifications/coordination-notification-rules';
import { changesBetween } from './changes';
import { ContactReader } from './contact-reader.service';
import { RECHECK_SUB_STATUS, START_SUB_STATUS } from './coordination-options';
import { CoordinationNumbersService } from './coordination-numbers.service';
import { CoordinationRefsService } from './coordination-refs.service';
import {
  CoordinationTimeline,
  type TimelineEntry,
  type Tx,
} from './coordination-timeline.service';
import {
  CallLogAttachmentRepository,
  CoordinationOptionRepository,
  TicketAttachmentRepository,
  TicketCommentRepository,
  TicketRepository,
} from './coordination.repositories';
import { readSegments } from './segments';
import { TicketAccessService } from './ticket-access.service';
import {
  TicketAssigneesService,
  type Assignee,
} from './ticket-assignees.service';
import { clockView, type ClockView } from './ticket-clock';
import { TicketClocksService } from './ticket-clocks.service';
import {
  TicketJobsService,
  type Budget,
  type StoredJob,
} from './ticket-jobs.service';
import { ticketFilters, ticketSegments } from './ticket-query';
import { TicketNoticesService } from './ticket-notices.service';
import {
  staleTicket,
  TicketReader,
  type TicketRow,
} from './ticket-reader.service';
import {
  CLOSED_STATUSES,
  nextStatus,
  type TicketAction,
  type TicketStatus,
} from './ticket-rules';
import {
  TICKET_TABS,
  type AssignTicketDto,
  type CancelTicketDto,
  type CompleteTicketDto,
  type CreateTicketDto,
  type HoldTicketDto,
  type ListTicketsQueryDto,
  type OpenTicketDto,
  type TicketReasonDto,
  type TicketReportDto,
  type TicketTab,
  type UpdateTicketDto,
} from './tickets.dto';

const LIST = {
  id: true,
  ticketNo: true,
  status: true,
  subject: true,
  createdAt: true,
  appointmentAt: true,
  unlistedCustomerName: true,
  customerId: true,
  locationId: true,
  locationText: true,
  customer: { select: { id: true, nameTh: true, branchName: true } },
  jobType: { select: { name: true } },
  workType: { select: { name: true } },
  subStatus: { select: { name: true } },
  assignee: { select: { displayName: true } },
  assigneeUnit: { select: { name: true } },
  slaClock: true,
} satisfies Prisma.TicketSelect;
type ListRow = Prisma.TicketGetPayload<{ select: typeof LIST }>;

/** ผ่านการตรวจทุกอย่างแล้ว รอเลขและ transaction. */
export interface TicketDraft {
  readonly job: StoredJob;
  readonly budget: Budget | null;
  readonly assignee: Assignee;
  readonly refTicketId: string | null;
  readonly onsiteContact: string | null;
  readonly appointmentAt: Date | null;
}

/** ช่องที่มาจากฟอร์ม Ticket หรือจาก Call log ที่เปิดต่อ. */
type OpeningData = Omit<
  Prisma.TicketUncheckedCreateInput,
  | keyof StoredJob
  | keyof Assignee
  | 'companyId'
  | 'ticketNo'
  | 'createdBy'
  | 'refTicketId'
  | 'onsiteContact'
  | 'appointmentAt'
>;

type Change = Prisma.TicketUncheckedUpdateManyInput;
/** ขั้นที่เปลี่ยนสถานะ. */
type MovingAction = Exclude<TicketAction, 'edit' | 'report' | 'attach'>;

const needs = (field: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field, reason: 'required' }]);

/**
 * Ticket: เปิด แก้ และเดินงานทุกขั้น (docs/features/customer-coordination.md).
 * ใครทำอะไรได้จากสถานะไหนอยู่ที่ `ticket-rules.ts` ที่เดียว.
 */
@Injectable()
export class TicketsService {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly comments: TicketCommentRepository,
    private readonly files: TicketAttachmentRepository,
    private readonly callLogFiles: CallLogAttachmentRepository,
    private readonly options: CoordinationOptionRepository,
    private readonly reader: TicketReader,
    private readonly access: TicketAccessService,
    private readonly refs: CoordinationRefsService,
    private readonly contacts: ContactReader,
    private readonly jobs: TicketJobsService,
    private readonly assignees: TicketAssigneesService,
    private readonly clocks: TicketClocksService,
    private readonly numbers: CoordinationNumbersService,
    private readonly timeline: CoordinationTimeline,
    private readonly notices: TicketNoticesService,
    private readonly transactions: PrismaTransactionService,
  ) {}

  // --- รายการ --------------------------------------------------------------

  async list(actor: Principal, query: ListTicketsQueryDto) {
    const { base, tabs } = await this.scope(actor, query);
    const companyId = actor.activeCompanyId;
    const [totals, calendar] = await Promise.all([
      Promise.all(
        TICKET_TABS.map((tab) =>
          this.tickets.count({
            where: { companyId, AND: [...base, tabs[tab]] },
          }),
        ),
      ),
      this.reader.calendar(companyId),
    ]);
    const counts = Object.fromEntries(
      TICKET_TABS.map((tab, index) => [tab, totals[index]]),
    ) as Record<TicketTab, number>;

    const rows = await this.rows<ListRow>(
      { companyId, AND: [...base, tabs[query.tab]] },
      query.sort,
      toSkipTake(query),
      LIST,
    );
    const [addressOf, customerName] = await Promise.all([
      this.contacts.addressesOf(rows),
      this.contacts.customerName(actor, query.customer_id),
    ]);
    const now = new Date();
    return {
      ...paginated(
        rows.map((row) => ({
          id: row.id,
          ticketNo: row.ticketNo,
          status: row.status,
          subStatusName: row.subStatus?.name ?? null,
          subject: row.subject,
          customerName: row.customer?.nameTh ?? row.unlistedCustomerName,
          branchName: row.customer?.branchName ?? null,
          location: addressOf(row),
          jobTypeName: row.jobType.name,
          workTypeName: row.workType.name,
          assigneeName: row.assignee?.displayName ?? null,
          teamName: row.assigneeUnit?.name ?? null,
          createdAt: row.createdAt,
          appointmentAt: row.appointmentAt,
          sla: row.slaClock && clockView(row.slaClock, calendar, now),
        })),
        query,
        counts[query.tab],
      ),
      counts,
      customerName,
    };
  }

  /** เงื่อนไขของรายการ ใช้ร่วมกับไฟล์ส่งออก. */
  async scope(actor: Principal, query: ListTicketsQueryDto) {
    const [visible, teamIds] = await Promise.all([
      this.access.visibleWhere(actor),
      this.access.teamIds(actor),
    ]);
    const tabs: Record<TicketTab, Prisma.TicketWhereInput> = {
      mine: { assigneeUserId: actor.userId },
      team: { assigneeOrgUnitId: { in: [...teamIds, ...actor.ledUnitIds] } },
      opened: { createdBy: actor.userId },
      all: {},
    };
    const base: Prisma.TicketWhereInput[] = [visible, ticketFilters(query)];
    if (query.due) {
      const ids = await this.clocks.idsDue(
        { companyId: actor.activeCompanyId, AND: [...base] },
        query.due,
        await this.reader.calendar(actor.activeCompanyId),
      );
      base.push({ id: { in: ids } });
    }
    return { base, tabs };
  }

  rows<Row>(
    where: Prisma.TicketWhereInput & { companyId: string },
    sort: string | undefined,
    page: { skip: number; take: number },
    select: Prisma.TicketSelect,
  ): Promise<Row[]> {
    const within = (part: Prisma.TicketWhereInput) => ({
      companyId: where.companyId,
      AND: [where, part],
    });
    return readSegments(
      ticketSegments(sort),
      page,
      async (segment, { skip, take }) =>
        (await this.tickets.findMany({
          where: within(segment.where),
          orderBy: segment.orderBy,
          skip,
          take,
          select,
        })) as unknown as Row[],
      (part) => this.tickets.count({ where: within(part) }),
    );
  }

  /** วันครบกำหนดของงานที่กำลังเลือกในฟอร์ม `null` = งานนี้ยังไม่ได้ตั้งเวลา. */
  async duePreview(
    actor: Principal,
    dto: OpenTicketDto['job'] & { appointment_at?: Date | null },
  ): Promise<ClockView | null> {
    const companyId = actor.activeCompanyId;
    const { budget } = await this.jobs.resolve(companyId, dto);
    if (!budget) return null;
    const now = new Date();
    return this.clocks.preview(
      budget,
      dto.appointment_at ?? now,
      await this.reader.calendar(companyId),
      now,
    );
  }

  // --- เปิดและแก้ ------------------------------------------------------------

  async create(actor: Principal, dto: CreateTicketDto) {
    const companyId = actor.activeCompanyId;
    const contact = await this.refs.contact(actor, dto, null);
    const draft = await this.draft(actor, dto);
    const ticketNo = await this.numbers.ticket(companyId);
    const id = await this.transactions.execute((prisma) =>
      this.open(
        actor,
        ticketNo,
        draft,
        { ...contact, requestedAt: dto.requested_at },
        { prisma },
      ),
    );
    await this.notices.happened(actor, id, 'created');
    return this.reader.detail(actor, id);
  }

  /** ตรวจทุกช่องก่อนขอเลข เลขจึงไม่เสียเมื่อฟอร์มผิด. */
  async draft(
    actor: Principal,
    dto: Omit<OpenTicketDto, 'message'>,
  ): Promise<TicketDraft> {
    const { data, budget } = await this.jobs.resolve(
      actor.activeCompanyId,
      dto.job,
    );
    return {
      job: data,
      budget,
      assignee: await this.assignees.resolve(actor, dto.assignee),
      refTicketId: await this.requireRef(actor, dto.ref_ticket_id ?? null),
      onsiteContact: dto.onsite_contact ?? null,
      appointmentAt: dto.appointment_at ?? null,
    };
  }

  async open(
    actor: Principal,
    ticketNo: string,
    draft: TicketDraft,
    data: OpeningData,
    option: Tx,
    fromCallLog?: { callLogNo: string; message: string | null },
  ): Promise<string> {
    const now = new Date();
    const { name, ...assignee } = draft.assignee;
    const { id } = (await this.tickets.create(
      {
        data: {
          ...data,
          ...draft.job,
          ...assignee,
          refTicketId: draft.refTicketId,
          onsiteContact: draft.onsiteContact,
          appointmentAt: draft.appointmentAt,
          companyId: actor.activeCompanyId,
          ticketNo,
          createdAt: now,
          createdBy: actor.userId,
        },
        select: { id: true },
      },
      option,
    )) as { id: string };
    await this.timeline.ticket(
      actor,
      id,
      {
        type: 'created',
        at: now,
        toStatus: 'new',
        data: {
          to: name,
          ...(fromCallLog ? { callLogNo: fromCallLog.callLogNo } : {}),
        },
        audit: { ticketNo, subject: data.subject },
      },
      option,
    );
    if (draft.budget)
      await this.clocks.start(
        id,
        draft.budget,
        draft.appointmentAt ?? now,
        actor.activeCompanyId,
        option,
      );
    if (data.callLogId) await this.copyFiles(data.callLogId, id, option);
    if (fromCallLog?.message)
      await this.addComment(actor, id, fromCallLog.message, option);
    return id;
  }

  async update(actor: Principal, id: string, dto: UpdateTicketDto) {
    const before = await this.reader.requireAction(actor, id, 'edit');
    const companyId = before.companyId;
    const contact = await this.refs.contact(actor, dto, before);
    const job = this.jobs.unchanged(dto.job, before)
      ? null
      : await this.jobs.resolve(companyId, dto.job);
    const refTicketId = dto.ref_ticket_id ?? null;
    if (refTicketId !== before.refTicketId)
      await this.requireRef(actor, refTicketId, id);
    const facts = await this.reader.facts(before);

    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(
        actor,
        before,
        {
          ...contact,
          ...job?.data,
          requestedAt: dto.requested_at,
          refTicketId,
          onsiteContact: dto.onsite_contact ?? null,
        },
        option,
        before.updatedAt,
      );
      const clock = before.slaClock;
      const budget = job
        ? job.budget
        : clock && {
            hours: Number(clock.budgetHours),
            coverage: clock.coverage as Budget['coverage'],
          };
      await this.clocks.replan(
        id,
        budget,
        contact.appointmentAt ?? before.createdAt,
        companyId,
        option,
      );
      const after = await this.reader.require(actor, id, option);
      const changes = changesBetween(
        facts,
        await this.reader.facts(after, option),
      );
      if (!changes.length) return;
      await this.timeline.ticket(
        actor,
        id,
        {
          type: 'updated',
          data: { changes: changes as unknown as Prisma.InputJsonArray },
        },
        option,
      );
    });
    return this.reader.detail(actor, id);
  }

  // --- เดินงาน --------------------------------------------------------------

  async receive(actor: Principal, id: string) {
    const row = await this.reader.requireAction(actor, id, 'receive');
    return this.act(actor, row, 'receive', {
      data: (now) => ({
        assigneeUserId: actor.userId,
        receivedAt: now,
        finishedAt: null,
      }),
      subStatusId: await this.startSubStatus(row),
    });
  }

  async hold(actor: Principal, id: string, dto: HoldTicketDto) {
    const row = await this.reader.requireAction(actor, id, 'hold');
    if (!dto.sub_status_id && !dto.reason)
      throw needs('reason', 'ใส่เหตุผล หรือเลือกสถานะย่อย');
    const subStatus = await this.subStatus(row, 'on_hold', dto.sub_status_id);
    return this.act(actor, row, 'hold', {
      subStatusId: subStatus?.id,
      event: { subStatus: subStatus?.name, reason: dto.reason },
    });
  }

  async resume(actor: Principal, id: string) {
    const row = await this.reader.requireAction(actor, id, 'resume');
    return this.act(actor, row, 'resume', {
      subStatusId: await this.startSubStatus(row),
    });
  }

  /** บันทึกผลไว้ก่อน ยังไม่ส่งให้ผู้เปิด. */
  async report(actor: Principal, id: string, dto: TicketReportDto) {
    const row = await this.reader.requireAction(actor, id, 'report');
    const data = await this.reportData(row, dto);
    const status = row.status as TicketStatus;
    const subStatus =
      dto.sub_status_id && dto.sub_status_id !== row.subStatusId
        ? await this.subStatus(row, status, dto.sub_status_id)
        : row.subStatus;
    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(
        actor,
        row,
        { ...data, subStatusId: subStatus?.id ?? null },
        option,
      );
      await this.timeline.ticket(actor, id, { type: 'reported' }, option);
    });
    return this.reader.detail(actor, id);
  }

  async finish(actor: Principal, id: string, dto: TicketReportDto) {
    const row = await this.reader.requireAction(actor, id, 'finish');
    if (!dto.work_hours)
      throw needs('work_hours', 'ใส่ชั่วโมงทำงานเป็นตัวเลขมากกว่า 0');
    const data = await this.reportData(row, dto);
    const subStatus = await this.subStatus(row, 'finished', dto.sub_status_id);
    return this.act(actor, row, 'finish', {
      data: (now) => ({ ...data, finishedAt: now }),
      subStatusId: subStatus?.id,
      event: { subStatus: subStatus?.name, workHours: dto.work_hours },
    });
  }

  async complete(actor: Principal, id: string, dto: CompleteTicketDto) {
    const row = await this.reader.requireAction(actor, id, 'complete');
    const subStatus = await this.subStatus(row, 'completed', dto.sub_status_id);
    return this.act(actor, row, 'complete', {
      data: (now) => ({ completedAt: now, summary: dto.summary ?? null }),
      subStatusId: subStatus?.id,
      event: { subStatus: subStatus?.name, note: dto.summary },
    });
  }

  /** ตีกลับให้แก้: ค่าของรอบที่แล้วอยู่ในไทม์ไลน์. */
  async reopen(actor: Principal, id: string, dto: TicketReasonDto) {
    const row = await this.reader.requireAction(actor, id, 'reopen');
    return this.act(actor, row, 'reopen', {
      data: () => ({ finishedAt: null }),
      subStatusId: await this.subStatusOf(row.companyId, RECHECK_SUB_STATUS),
      event: {
        reason: dto.reason,
        previous: await this.previousRound(row, 'finishedAt'),
      },
    });
  }

  /** คนใหม่ต้องกดรับเอง. คนที่กดอาจไม่เห็นใบนี้แล้วจึงคืน `null` ได้. */
  async assign(actor: Principal, id: string, dto: AssignTicketDto) {
    const row = await this.reader.requireAction(actor, id, 'assign');
    const { name, ...assignee } = await this.assignees.resolve(actor, dto);
    await this.write(actor, row, 'assign', {
      data: () => ({ ...assignee, receivedAt: null }),
      event: {
        to: name,
        reason: dto.reason,
        previous: await this.previousRound(row, 'receivedAt'),
      },
    });
    return { ticket: await this.reader.detailIfVisible(actor, id) };
  }

  async return(actor: Principal, id: string, dto: TicketReasonDto) {
    const row = await this.reader.requireAction(actor, id, 'return');
    return this.act(actor, row, 'return', {
      data: (now) => ({ returnReason: dto.reason, returnedAt: now }),
      event: { reason: dto.reason },
    });
  }

  async resubmit(actor: Principal, id: string, dto: TicketReasonDto) {
    const row = await this.reader.requireAction(actor, id, 'resubmit');
    return this.act(actor, row, 'resubmit', {
      data: () => ({ receivedAt: null }),
      event: {
        note: dto.reason,
        previous: await this.previousRound(row, 'receivedAt'),
      },
    });
  }

  async cancel(actor: Principal, id: string, dto: CancelTicketDto) {
    const row = await this.reader.requireAction(actor, id, 'cancel');
    const subStatus = await this.subStatus(row, 'cancelled', dto.sub_status_id);
    return this.act(actor, row, 'cancel', {
      data: () => ({ cancelReason: dto.reason }),
      subStatusId: subStatus?.id,
      event: { subStatus: subStatus?.name, reason: dto.reason },
    });
  }

  /** ทุกคนที่เห็นใบใส่ความเห็นได้จนกว่างานจะจบ. */
  async comment(actor: Principal, id: string, body: string) {
    const row = await this.reader.require(actor, id);
    if (CLOSED_STATUSES.includes(row.status as TicketStatus))
      throw new AppError(
        'CONFLICT',
        `${row.status === 'cancelled' ? 'ยกเลิก' : 'ปิด'}แล้ว จึงเพิ่มความเห็นไม่ได้`,
      );
    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(actor, row, {}, option);
      await this.addComment(actor, id, body, option);
    });
    await this.notices.happened(actor, id, 'commented', body);
    return this.reader.detail(actor, id);
  }

  /** ล็อกแถวด้วยสถานะและผู้รับที่อ่านมา: กดรับพร้อมกันสองคน คนที่สองได้ 409. */
  async move(
    actor: Principal,
    row: Pick<TicketRow, 'id' | 'companyId' | 'status' | 'assigneeUserId'>,
    data: Change,
    option: Tx,
    /** ใส่เมื่อเขียนจากค่าที่อ่านมา: มีคนแก้ใบนี้หลังจากอ่านก็ได้ 409. */
    unchangedSince?: Date,
  ): Promise<void> {
    const { count } = await this.tickets.updateMany(
      {
        where: {
          id: row.id,
          companyId: row.companyId,
          status: row.status,
          assigneeUserId: row.assigneeUserId,
          updatedAt: unchangedSince,
        },
        data: { ...data, updatedBy: actor.userId },
      },
      option,
    );
    if (count !== 1) throw staleTicket();
  }

  private async act(
    actor: Principal,
    row: TicketRow,
    action: MovingAction,
    change: Parameters<TicketsService['write']>[3],
  ) {
    await this.write(actor, row, action, change);
    return this.reader.detail(actor, row.id);
  }

  /** เปลี่ยนสถานะ เขียนไทม์ไลน์ แล้วคำนวณนาฬิกาจากไทม์ไลน์ ใน transaction เดียว. */
  private async write(
    actor: Principal,
    row: TicketRow,
    action: MovingAction,
    change: {
      data?: (now: Date) => Change;
      subStatusId?: string | null;
      event?: Record<string, unknown>;
    },
  ): Promise<void> {
    const status = nextStatus(action);
    const now = new Date();
    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(
        actor,
        row,
        {
          ...change.data?.(now),
          status,
          subStatusId: change.subStatusId ?? null,
        },
        option,
      );
      const entry: TimelineEntry = {
        type: EVENT_OF[action],
        at: now,
        fromStatus: row.status,
        toStatus: status,
        data: present(change.event),
      };
      await this.timeline.ticket(actor, row.id, entry, option);
      if (row.slaClock) await this.clocks.sync(row.id, row.companyId, option);
    });
    const { subStatus, reason, note } = change.event ?? {};
    await this.notices.happened(
      actor,
      row.id,
      EVENT_OF[action],
      [subStatus, reason, note].filter(Boolean).join(' · '),
    );
  }

  /** ไฟล์จริงไฟล์เดียวและเลขเดียว มีแถวทั้งสองใบ. */
  private async copyFiles(
    callLogId: string,
    ticketId: string,
    option: Tx,
  ): Promise<void> {
    const files = (await this.callLogFiles.findMany(
      {
        where: { callLogId, removedAt: null },
        select: {
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          storageKey: true,
          uploadedById: true,
          uploadedAt: true,
        },
      },
      option,
    )) as unknown as Omit<Prisma.TicketAttachmentCreateManyInput, 'ticketId'>[];
    if (!files.length) return;
    await this.files.createMany(
      {
        data: files.map((file) => ({ ...file, ticketId, purpose: 'request' })),
      },
      option,
    );
  }

  private async addComment(
    actor: Principal,
    ticketId: string,
    body: string,
    option: Tx,
  ): Promise<void> {
    await this.comments.create(
      { data: { ticketId, authorId: actor.userId, body } },
      option,
    );
    await this.timeline.log(
      actor,
      'ticket',
      ticketId,
      { type: 'commented' },
      option,
    );
  }

  private async reportData(row: TicketRow, dto: TicketReportDto) {
    const { companyId } = row;
    const causeId = dto.cause_id ?? null;
    if (causeId && causeId !== row.causeId)
      await this.refs.requireOption(companyId, 'cause', causeId, 'cause_id');
    const solutionTypeId = dto.solution_type_id ?? null;
    if (solutionTypeId && solutionTypeId !== row.solutionTypeId)
      await this.refs.requireOption(
        companyId,
        'solution_type',
        solutionTypeId,
        'solution_type_id',
      );
    return {
      causeId,
      problem: dto.problem ?? null,
      solutionTypeId,
      solution: dto.solution ?? null,
      result: dto.result ?? null,
      workHours: dto.work_hours ?? null,
    };
  }

  private async subStatus(
    row: TicketRow,
    forStatus: TicketStatus,
    id: string | null | undefined,
  ) {
    if (!id) return null;
    return this.refs.requireOption(
      row.companyId,
      'sub_status',
      id,
      'sub_status_id',
      { forStatus },
    );
  }

  private startSubStatus(row: TicketRow): Promise<string | null> {
    return row.requestType === 'Incident'
      ? this.subStatusOf(row.companyId, START_SUB_STATUS)
      : Promise.resolve(null);
  }

  private async subStatusOf(
    companyId: string,
    code: string,
  ): Promise<string | null> {
    const found = (await this.options.findFirst({
      where: { companyId, kind: 'sub_status', code, active: true },
      select: { id: true },
    })) as { id: string } | null;
    return found?.id ?? null;
  }

  private async previousRound(row: TicketRow, at: 'receivedAt' | 'finishedAt') {
    if (!row[at] || !row.assigneeUserId) return undefined;
    const people = await this.contacts.peopleOf([row.assigneeUserId]);
    return present({
      name: people.get(row.assigneeUserId)?.displayName,
      [at]: row[at].toISOString(),
      workHours: row.workHours === null ? undefined : Number(row.workHours),
    });
  }

  private async requireRef(
    actor: Principal,
    id: string | null,
    self?: string,
  ): Promise<string | null> {
    if (!id) return null;
    const seen =
      id !== self &&
      (await this.tickets.count({
        where: { id, AND: [await this.access.visibleWhere(actor)] },
      }));
    if (!seen)
      throw new AppError('VALIDATION_FAILED', 'เลือก Ticket จากรายการ', [
        { field: 'ref_ticket_id', reason: 'unknown' },
      ]);
    return id;
  }
}

const EVENT_OF = {
  receive: 'received',
  hold: 'held',
  resume: 'resumed',
  finish: 'finished',
  complete: 'completed',
  reopen: 'reopened',
  assign: 'assigned',
  return: 'returned',
  resubmit: 'resubmitted',
  cancel: 'cancelled',
} as const satisfies Record<MovingAction, TicketNotice>;

/** ตัดช่องที่ไม่มีค่าออก ไทม์ไลน์จึงเก็บเฉพาะสิ่งที่กรอก. */
function present(
  data: Record<string, unknown> | undefined,
): Prisma.InputJsonObject | undefined {
  if (!data) return undefined;
  return Object.fromEntries(
    Object.entries(data).filter(
      ([, value]) => value !== null && value !== undefined,
    ),
  ) as Prisma.InputJsonObject;
}
