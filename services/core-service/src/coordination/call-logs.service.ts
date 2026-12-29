import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  AuditWriter,
  auditActor,
  paginated,
  Principal,
  PrismaTransactionService,
  toSkipTake,
  type TxOption,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { changesBetween } from './call-log-changes';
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
import { CoordinationNumbersService } from './coordination-numbers.service';
import { CoordinationRefsService } from './coordination-refs.service';
import {
  CallLogCommentRepository,
  CallLogEventRepository,
  CallLogRepository,
} from './coordination.repositories';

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
} satisfies Prisma.CallLogSelect;
type ListRow = Prisma.CallLogGetPayload<{ select: typeof LIST }>;

export type CallLogEventType =
  | 'created'
  | 'updated'
  | 'closed'
  | 'cancelled'
  | 'follow_up_set'
  | 'followed_up'
  | 'files_added'
  | 'file_removed';

type Tx = TxOption & Required<Pick<TxOption, 'prisma'>>;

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
    private readonly events: CallLogEventRepository,
    private readonly comments: CallLogCommentRepository,
    private readonly reader: CallLogReader,
    private readonly refs: CoordinationRefsService,
    private readonly numbers: CoordinationNumbersService,
    private readonly people: CompanyMemberRepository,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
  ) {}

  async list(actor: Principal, query: ListCallLogsQueryDto) {
    const tabs = {
      mine: { ownerUserId: actor.userId },
      all: {},
    } satisfies Record<string, Prisma.CallLogWhereInput>;
    const base = [this.reader.visibleWhere(actor), callLogFilters(query)];
    const companyId = actor.activeCompanyId;
    const [mine, all] = await Promise.all([
      this.callLogs.count({ where: { companyId, AND: [...base, tabs.mine] } }),
      this.callLogs.count({ where: { companyId, AND: base } }),
    ]);

    let { skip, take } = toSkipTake(query);
    const rows: ListRow[] = [];
    const segments = callLogSegments(query.sort);
    for (const { where, orderBy } of segments) {
      if (!take) break;
      const segment = {
        companyId,
        AND: [...base, tabs[query.tab], where],
      };
      const found = (await this.callLogs.findMany({
        where: segment,
        orderBy,
        skip,
        take,
        select: LIST,
      })) as unknown as ListRow[];
      rows.push(...found);
      take -= found.length;
      if (segments.length > 1) {
        const size = await this.callLogs.count({ where: segment });
        skip = Math.max(0, skip - size);
      }
    }

    const people = await this.reader.peopleOf(
      rows.map((row) => row.ownerUserId),
    );
    return {
      ...paginated(
        rows.map(({ ownerUserId, type, channel, customer, ...row }) => ({
          ...row,
          customerId: customer?.id ?? null,
          customerName: customer?.nameTh ?? row.unlistedCustomerName,
          branchName: customer?.branchName ?? null,
          typeName: type.name,
          channelName: channel?.name ?? null,
          ownerName:
            (ownerUserId && people.get(ownerUserId)?.displayName) || null,
        })),
        query,
        query.tab === 'mine' ? mine : all,
      ),
      counts: { mine, all },
    };
  }

  async create(actor: Principal, dto: RecordCallLogDto) {
    const companyId = actor.activeCompanyId;
    const data = await this.refs.resolve(actor, dto, null);
    const closing = dto.outcome === 'close';
    const result = closing ? (dto.result ?? null) : null;
    if (closing) await this.assertResult(companyId, data.typeId, result);
    const followUpAt = closing ? null : (dto.follow_up_at ?? null);

    const ownerOrgUnitId = await this.people.orgUnitIdOf(
      actor.userId,
      companyId,
    );
    const callLogNo = await this.numbers.callLog(companyId);
    const id = await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const row = (await this.callLogs.create(
        {
          data: {
            ...data,
            companyId,
            callLogNo,
            status: closing ? 'closed' : 'new',
            closedAt: closing ? new Date() : null,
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
      await this.record(actor, row.id, 'created', option, {
        toStatus: 'new',
        audit: { callLogNo, subject: data.subject },
      });
      if (closing) {
        await this.record(actor, row.id, 'closed', option, {
          fromStatus: 'new',
          toStatus: 'closed',
          data: { result },
        });
      } else if (followUpAt) {
        await this.record(actor, row.id, 'follow_up_set', option, {
          data: { at: followUpAt.toISOString() },
        });
      }
      return row.id;
    });
    return this.reader.detail(actor, id);
  }

  async update(actor: Principal, id: string, dto: UpdateCallLogDto) {
    const before = await this.reader.requireOwn(actor, id);
    if (before.status === 'cancelled') throw moved();
    const closed = before.status === 'closed';
    if (closed && !dto.reason) throw needs('reason', 'ใส่เหตุผลที่แก้หลังปิด');
    const data = await this.refs.resolve(actor, dto, before);
    const result = closed ? (dto.result ?? null) : before.result;
    if (closed) await this.assertResult(before.companyId, data.typeId, result);
    const facts = await this.reader.facts(before);

    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(actor, before, { ...data, result }, option);
      const after = await this.reader.require(actor, id, option);
      const changes = changesBetween(
        facts,
        await this.reader.facts(after, option),
      );
      if (!changes.length) return;
      await this.record(actor, id, 'updated', option, {
        data: {
          ...(closed ? { reason: dto.reason } : {}),
          changes: changes as unknown as Prisma.InputJsonArray,
        },
      });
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
      await this.comments.create(
        { data: { callLogId: id, authorId: actor.userId, body } },
        option,
      );
      await this.audit.record(
        {
          eventType: 'coordination.call_log.commented',
          companyId: row.companyId,
          ...auditActor(actor),
          resourceType: 'call_log',
          resourceId: id,
        },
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
  ): Promise<void> {
    const { count } = await this.callLogs.updateMany(
      {
        where: {
          id: row.id,
          companyId: row.companyId,
          status: row.status,
          followUpAt: row.followUpAt,
        },
        data: { ...data, updatedBy: actor.userId },
      },
      option,
    );
    if (count !== 1) throw moved();
  }

  /** ไทม์ไลน์หนึ่งบรรทัดกับ audit หนึ่งแถว. เรียกหลัง `move` ซึ่งล็อกแถวไว้ ลำดับจึงไม่ชนกัน. */
  async record(
    actor: Principal,
    callLogId: string,
    type: CallLogEventType,
    option: Tx,
    event: {
      fromStatus?: string;
      toStatus?: string;
      data?: Prisma.InputJsonObject;
      audit?: Prisma.InputJsonObject;
    } = {},
  ): Promise<void> {
    const last = (await this.events.findFirst(
      {
        where: { callLogId },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      },
      option,
    )) as { seq: number } | null;
    const { audit, ...rest } = event;
    await this.events.create(
      {
        data: {
          callLogId,
          seq: (last?.seq ?? 0) + 1,
          type,
          actorId: actor.userId,
          ...rest,
        },
      },
      option,
    );
    await this.audit.record(
      {
        eventType: `coordination.call_log.${type}`,
        companyId: actor.activeCompanyId,
        ...auditActor(actor),
        resourceType: 'call_log',
        resourceId: callLogId,
        after: { ...audit, ...event.data },
      },
      option,
    );
  }

  private async act(
    actor: Principal,
    row: CallLogRow,
    type: CallLogEventType,
    change: {
      data: Prisma.CallLogUncheckedUpdateManyInput;
      event: Parameters<CallLogsService['record']>[4];
    },
  ) {
    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.move(actor, row, change.data, option);
      await this.record(actor, row.id, type, option, change.event);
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
}
