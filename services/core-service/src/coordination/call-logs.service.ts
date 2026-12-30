import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  hasPermission,
  paginated,
  Principal,
  PrismaTransactionService,
  toSkipTake,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { changesBetween } from './changes';
import { callLogFilters, callLogSegments } from './call-log-query';
import { CallLogReader, type CallLogRow } from './call-log-reader.service';
import type {
  CancelCallLogDto,
  CloseCallLogDto,
  RecordCallLogDto,
  FollowedUpDto,
  ListCallLogsQueryDto,
  SetFollowUpDto,
  UpdateCallLogDto,
} from './call-logs.dto';
import { ContactReader } from './contact-reader.service';
import { CoordinationNumbersService } from './coordination-numbers.service';
import { CoordinationRefsService } from './coordination-refs.service';
import {
  CoordinationTimeline,
  type TimelineEntry,
  type Tx,
} from './coordination-timeline.service';
import {
  CallLogCommentRepository,
  CallLogRepository,
  TicketRepository,
} from './coordination.repositories';
import { readSegments } from './segments';
import { TicketAccessService } from './ticket-access.service';
import { TicketNoticesService } from './ticket-notices.service';
import type { OpenTicketDto } from './tickets.dto';
import { TicketsService } from './tickets.service';

const LIST = {
  id: true,
  callLogNo: true,
  status: true,
  subject: true,
  contactedAt: true,
  followUpAt: true,
  ownerUserId: true,
  contactName: true,
  contactPhone: true,
  unlistedCustomerName: true,
  customer: { select: { id: true, nameTh: true, branchName: true } },
  type: { select: { name: true } },
  channel: { select: { name: true } },
  ticket: { select: { id: true, ticketNo: true, status: true } },
} satisfies Prisma.CallLogSelect;
type ListRow = Prisma.CallLogGetPayload<{ select: typeof LIST }>;

export type CallLogEventType =
  | 'created'
  | 'updated'
  | 'closed'
  | 'cancelled'
  | 'follow_up_set'
  | 'followed_up'
  | 'ticket_opened'
  | 'files_added'
  | 'file_removed';

type CallLogEntry = TimelineEntry & { readonly type: CallLogEventType };

const openedEntry = (ticketNo: string): CallLogEntry => ({
  type: 'ticket_opened',
  fromStatus: 'new',
  toStatus: 'closed',
  data: { ticketNo },
});

const needs = (field: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field, reason: 'required' }]);
const moved = () =>
  new AppError(
    'CONFLICT',
    'สถานะของ Call log เปลี่ยนไปแล้ว โหลดหน้าใหม่แล้วลองอีกครั้ง',
    [{ field: 'status', reason: 'stale' }],
  );

/**
 * Call log: บันทึก แก้ ปิด ยกเลิก และติดตาม (docs/features/customer-coordination.md).
 * ทุกการเปลี่ยนเขียนไทม์ไลน์และ audit ใน transaction เดียวกัน.
 */
@Injectable()
export class CallLogsService {
  constructor(
    private readonly callLogs: CallLogRepository,
    private readonly comments: CallLogCommentRepository,
    private readonly tickets: TicketsService,
    private readonly ticketRows: TicketRepository,
    private readonly ticketAccess: TicketAccessService,
    private readonly reader: CallLogReader,
    private readonly contacts: ContactReader,
    private readonly refs: CoordinationRefsService,
    private readonly numbers: CoordinationNumbersService,
    private readonly people: CompanyMemberRepository,
    private readonly timeline: CoordinationTimeline,
    private readonly notices: TicketNoticesService,
    private readonly transactions: PrismaTransactionService,
  ) {}

  async list(actor: Principal, query: ListCallLogsQueryDto) {
    const { base, tabs } = this.scope(actor, query);
    const companyId = actor.activeCompanyId;
    const [mine, all] = await Promise.all([
      this.callLogs.count({ where: { companyId, AND: [...base, tabs.mine] } }),
      this.callLogs.count({ where: { companyId, AND: base } }),
    ]);
    const rows = await this.rows<ListRow>(
      { companyId, AND: [...base, tabs[query.tab]] },
      query.sort,
      toSkipTake(query),
      LIST,
    );
    const [people, openable, customerName] = await Promise.all([
      this.contacts.peopleOf(rows.map((row) => row.ownerUserId)),
      this.openableTickets(
        actor,
        rows.map((row) => row.ticket?.id),
      ),
      this.contacts.customerName(actor, query.customer_id),
    ]);
    return {
      ...paginated(
        rows.map(
          ({ ownerUserId, type, channel, customer, ticket, ...row }) => ({
            ...row,
            customerId: customer?.id ?? null,
            customerName: customer?.nameTh ?? row.unlistedCustomerName,
            branchName: customer?.branchName ?? null,
            typeName: type.name,
            channelName: channel?.name ?? null,
            ownerName:
              (ownerUserId && people.get(ownerUserId)?.displayName) || null,
            /** `id` เป็น null = ผู้ดูเปิด Ticket นั้นไม่ได้. */
            ticket: ticket && {
              ...ticket,
              id: openable.has(ticket.id) ? ticket.id : null,
            },
          }),
        ),
        query,
        query.tab === 'mine' ? mine : all,
      ),
      counts: { mine, all },
      customerName,
    };
  }

  /** เงื่อนไขของรายการ ใช้ร่วมกับไฟล์ส่งออก. */
  scope(actor: Principal, query: ListCallLogsQueryDto) {
    return {
      base: [
        this.reader.visibleWhere(actor),
        callLogFilters(query),
      ] as Prisma.CallLogWhereInput[],
      tabs: {
        mine: { ownerUserId: actor.userId },
        all: {},
      } satisfies Record<string, Prisma.CallLogWhereInput>,
    };
  }

  rows<Row>(
    where: Prisma.CallLogWhereInput & { companyId: string },
    sort: string | undefined,
    page: { skip: number; take: number },
    select: Prisma.CallLogSelect,
  ): Promise<Row[]> {
    const within = (part: Prisma.CallLogWhereInput) => ({
      companyId: where.companyId,
      AND: [where, part],
    });
    return readSegments(
      callLogSegments(sort),
      page,
      async (segment, { skip, take }) =>
        (await this.callLogs.findMany({
          where: within(segment.where),
          orderBy: segment.orderBy,
          skip,
          take,
          select,
        })) as unknown as Row[],
      (part) => this.callLogs.count({ where: within(part) }),
    );
  }

  async create(actor: Principal, dto: RecordCallLogDto) {
    const companyId = actor.activeCompanyId;
    const opening = dto.outcome === 'ticket' ? dto.ticket : undefined;
    if (opening) {
      this.assertMayOpenTicket(actor);
      dto.work_type_id = opening.job.work_type_id;
    }
    const data = await this.refs.callLog(actor, dto, null);
    const draft = opening && (await this.tickets.draft(actor, opening));
    const closed = dto.outcome !== 'follow';
    const result = dto.outcome === 'close' ? (dto.result ?? null) : null;
    if (dto.outcome === 'close')
      await this.assertResult(companyId, data.typeId, result);
    const followUpAt = closed ? null : (dto.follow_up_at ?? null);

    const ownerOrgUnitId = await this.people.orgUnitIdOf(
      actor.userId,
      companyId,
    );
    const { callLogNo, ticketNo } = draft
      ? await this.numbers.callLogWithTicket(companyId)
      : { callLogNo: await this.numbers.callLog(companyId), ticketNo: '' };
    const { id, ticketId } = await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const row = (await this.callLogs.create(
        {
          data: {
            ...data,
            companyId,
            callLogNo,
            status: closed ? 'closed' : 'new',
            closedAt: closed ? new Date() : null,
            result,
            followUpAt,
            ownerUserId: actor.userId,
            ownerOrgUnitId,
            createdBy: actor.userId,
          },
          select: { id: true },
        },
        option,
      )) as { id: string };
      const record = (entry: CallLogEntry) =>
        this.record(actor, row.id, entry, option);
      await record({
        type: 'created',
        toStatus: 'new',
        audit: { callLogNo, subject: data.subject },
      });
      let ticketId: string | null = null;
      if (draft) {
        ticketId = await this.tickets.open(
          actor,
          ticketNo,
          draft,
          { ...ticketData(data), callLogId: row.id },
          option,
          { callLogNo, message: opening?.message ?? null },
        );
        await record(openedEntry(ticketNo));
      } else if (closed) {
        await record({
          type: 'closed',
          fromStatus: 'new',
          toStatus: 'closed',
          data: { result },
        });
      } else if (followUpAt) {
        await record({
          type: 'follow_up_set',
          data: { at: followUpAt.toISOString() },
        });
      }
      return { id: row.id, ticketId };
    });
    if (ticketId) await this.notices.happened(actor, ticketId, 'created');
    return this.reader.detail(actor, id);
  }

  /** ให้ทีมอื่นทำต่อ: เปิด Ticket แล้วปิด Call log ใน transaction เดียว. */
  async openTicket(actor: Principal, id: string, dto: OpenTicketDto) {
    this.assertMayOpenTicket(actor);
    const row = await this.requireStatus(actor, id, 'new');
    const draft = await this.tickets.draft(actor, dto);
    const ticketNo = await this.numbers.ticket(row.companyId);
    const ticketId = await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(
        actor,
        row,
        { status: 'closed', closedAt: new Date(), followUpAt: null },
        option,
        row.updatedAt,
      );
      const opened = await this.tickets.open(
        actor,
        ticketNo,
        draft,
        { ...ticketData(row), callLogId: id },
        option,
        { callLogNo: row.callLogNo, message: dto.message ?? null },
      );
      await this.record(actor, id, openedEntry(ticketNo), option);
      return opened;
    });
    await this.notices.happened(actor, ticketId, 'created');
    return this.reader.detail(actor, id);
  }

  async update(actor: Principal, id: string, dto: UpdateCallLogDto) {
    const before = await this.reader.requireOwn(actor, id);
    if (before.status === 'cancelled') throw moved();
    const closed = before.status === 'closed';
    if (closed && !dto.reason) throw needs('reason', 'ใส่เหตุผลที่แก้หลังปิด');
    const data = await this.refs.callLog(actor, dto, before);
    // เปิด Ticket ต่อแล้ว ผลอยู่ที่ Ticket
    const reports = closed && !before.ticket;
    const result = reports ? (dto.result ?? null) : before.result;
    if (reports) await this.assertResult(before.companyId, data.typeId, result);
    const facts = await this.reader.facts(before);

    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(
        actor,
        before,
        { ...data, result },
        option,
        before.updatedAt,
      );
      const after = await this.reader.require(actor, id, option);
      const changes = changesBetween(
        facts,
        await this.reader.facts(after, option),
      );
      if (!changes.length) return;
      await this.record(
        actor,
        id,
        {
          type: 'updated',
          data: {
            ...(closed ? { reason: dto.reason } : {}),
            changes: changes as unknown as Prisma.InputJsonArray,
          },
        },
        option,
      );
    });
    return this.reader.detail(actor, id);
  }

  async close(actor: Principal, id: string, dto: CloseCallLogDto) {
    const row = await this.requireStatus(actor, id, 'new');
    const result = dto.result ?? null;
    if (!result && row.type.requiresResult) throw needs('result', 'ใส่ผลลัพธ์');
    return this.act(actor, row, 'closed', {
      data: { status: 'closed', closedAt: new Date(), result },
      event: { fromStatus: 'new', toStatus: 'closed', data: { result } },
    });
  }

  async cancel(actor: Principal, id: string, dto: CancelCallLogDto) {
    const row = await this.requireStatus(actor, id, 'new');
    return this.act(actor, row, 'cancelled', {
      data: {
        status: 'cancelled',
        cancelReason: dto.reason,
        followUpAt: null,
      },
      event: {
        fromStatus: 'new',
        toStatus: 'cancelled',
        data: { reason: dto.reason },
      },
    });
  }

  /** ตั้งหรือเลื่อนได้แม้ปิดแล้ว วันใหม่จะเตือนอีกครั้ง. */
  async setFollowUp(actor: Principal, id: string, dto: SetFollowUpDto) {
    const row = await this.reader.requireOwn(actor, id);
    if (row.status === 'cancelled') throw moved();
    return this.act(actor, row, 'follow_up_set', {
      data: { followUpAt: dto.follow_up_at, followUpNotifiedAt: null },
      event: { data: { at: dto.follow_up_at.toISOString() } },
    });
  }

  /** ติดตามแล้วหลังปิด: ผลการติดตามต่อท้ายผลลัพธ์เดิม. */
  async followedUp(actor: Principal, id: string, dto: FollowedUpDto) {
    const row = await this.requireStatus(actor, id, 'closed');
    if (!row.followUpAt) throw moved();
    return this.act(actor, row, 'followed_up', {
      data: {
        followUpAt: null,
        result: [row.result, dto.note].filter(Boolean).join('\n'),
      },
      event: { data: { note: dto.note } },
    });
  }

  /** ทุกคนที่เห็นใบใส่ความเห็นได้ รวมหลังปิด แต่ไม่รวมใบที่ยกเลิก. */
  async comment(actor: Principal, id: string, body: string) {
    const row = await this.reader.require(actor, id);
    if (row.status === 'cancelled')
      throw new AppError('CONFLICT', 'ยกเลิกแล้ว จึงเพิ่มความเห็นไม่ได้');
    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(actor, row, {}, option);
      await this.comments.create(
        { data: { callLogId: id, authorId: actor.userId, body } },
        option,
      );
      await this.timeline.log(
        actor,
        'call_log',
        id,
        { type: 'commented' },
        option,
      );
    });
    return this.reader.detail(actor, id);
  }

  /** ล็อกแถวด้วยสถานะที่อ่านมา: กดพร้อมกันสองแท็บ คนที่สองได้ 409 ไม่ใช่ทับกัน. */
  async move(
    actor: Principal,
    row: Pick<CallLogRow, 'id' | 'companyId' | 'status' | 'followUpAt'>,
    data: Prisma.CallLogUncheckedUpdateManyInput,
    option: Tx,
    /** ใส่เมื่อเขียนจากค่าที่อ่านมา: มีคนแก้ใบนี้หลังจากอ่านก็ได้ 409. */
    unchangedSince?: Date,
  ): Promise<void> {
    const { count } = await this.callLogs.updateMany(
      {
        where: {
          id: row.id,
          companyId: row.companyId,
          status: row.status,
          followUpAt: row.followUpAt,
          updatedAt: unchangedSince,
        },
        data: { ...data, updatedBy: actor.userId },
      },
      option,
    );
    if (count !== 1) throw moved();
  }

  /** เรียกหลัง `move` ซึ่งล็อกแถวไว้. */
  record(
    actor: Principal,
    callLogId: string,
    entry: CallLogEntry,
    option: Tx,
  ): Promise<void> {
    return this.timeline.callLog(actor, callLogId, entry, option);
  }

  private async act(
    actor: Principal,
    row: CallLogRow,
    type: CallLogEventType,
    change: {
      data: Prisma.CallLogUncheckedUpdateManyInput;
      event: Omit<TimelineEntry, 'type'>;
    },
  ) {
    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(actor, row, change.data, option);
      await this.record(actor, row.id, { type, ...change.event }, option);
    });
    return this.reader.detail(actor, row.id);
  }

  private async requireStatus(
    actor: Principal,
    id: string,
    status: 'new' | 'closed',
  ): Promise<CallLogRow> {
    const row = await this.reader.requireOwn(actor, id);
    if (row.status !== status) throw moved();
    return row;
  }

  private async assertResult(
    companyId: string,
    typeId: string,
    result: string | null,
  ): Promise<void> {
    if (result || !(await this.refs.requiresResult(companyId, typeId))) return;
    throw needs('result', 'ใส่ผลลัพธ์');
  }

  private assertMayOpenTicket(actor: Principal): void {
    if (!hasPermission(actor, 'ticket.create'))
      throw new AppError('FORBIDDEN', 'คุณไม่มีสิทธิ์เปิด Ticket');
  }

  private async openableTickets(
    actor: Principal,
    ids: readonly (string | undefined)[],
  ): Promise<Set<string>> {
    const wanted = ids.filter((id): id is string => id !== undefined);
    if (!wanted.length || !hasPermission(actor, 'ticket.read'))
      return new Set();
    const rows = (await this.ticketRows.findMany({
      where: {
        id: { in: wanted },
        AND: [await this.ticketAccess.visibleWhere(actor)],
      },
      select: { id: true },
    })) as { id: string }[];
    return new Set(rows.map((row) => row.id));
  }
}

/** ช่องของ Call log ที่ตามไปที่ Ticket. */
const ticketData = (row: TicketSource) => ({
  subject: row.subject,
  detail: row.detail,
  channelId: row.channelId,
  requestedAt: row.contactedAt,
  customerId: row.customerId,
  unlistedCustomerName: row.unlistedCustomerName,
  locationId: row.locationId,
  locationText: row.locationText,
  contactId: row.contactId,
  contactName: row.contactName,
  contactPhone: row.contactPhone,
  contactEmail: row.contactEmail,
  callerName: row.callerName,
  callerPhone: row.callerPhone,
  callerEmail: row.callerEmail,
  assetId: row.assetId,
  contractId: row.contractId,
  saleUserId: row.saleUserId,
  distance: row.distance,
});
type TicketSource = Omit<
  Awaited<ReturnType<CoordinationRefsService['callLog']>>,
  'distance'
> &
  Pick<Prisma.TicketUncheckedCreateInput, 'distance'>;
