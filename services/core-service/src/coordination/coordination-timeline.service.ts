import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AuditWriter,
  auditActor,
  Principal,
  type TxOption,
} from '@request-management/share';
import {
  CallLogEventRepository,
  TicketEventRepository,
} from './coordination.repositories';

export type Tx = TxOption & Required<Pick<TxOption, 'prisma'>>;

export interface TimelineEntry {
  readonly type: string;
  readonly at?: Date;
  readonly fromStatus?: string;
  readonly toStatus?: string;
  /** แสดงบนไทม์ไลน์ และลง audit ด้วย. */
  readonly data?: Prisma.InputJsonObject;
  /** ลง audit อย่างเดียว. */
  readonly audit?: Prisma.InputJsonObject;
}

const LAST = { orderBy: { seq: 'desc' }, select: { seq: true } } as const;

/**
 * ไทม์ไลน์หนึ่งบรรทัดกับ audit หนึ่งแถว ใน transaction เดียวกับงาน.
 * เรียกหลังล็อกแถวของใบนั้นแล้ว ลำดับจึงไม่ชนกัน.
 */
@Injectable()
export class CoordinationTimeline {
  constructor(
    private readonly callLogEvents: CallLogEventRepository,
    private readonly ticketEvents: TicketEventRepository,
    private readonly audit: AuditWriter,
  ) {}

  async callLog(
    actor: Principal,
    callLogId: string,
    entry: TimelineEntry,
    option: Tx,
  ): Promise<void> {
    const last = (await this.callLogEvents.findFirst(
      { where: { callLogId }, ...LAST },
      option,
    )) as { seq: number } | null;
    await this.callLogEvents.create(
      { data: { callLogId, ...eventRow(actor, last, entry) } },
      option,
    );
    await this.log(actor, 'call_log', callLogId, entry, option);
  }

  async ticket(
    actor: Principal,
    ticketId: string,
    entry: TimelineEntry,
    option: Tx,
  ): Promise<void> {
    const last = (await this.ticketEvents.findFirst(
      { where: { ticketId }, ...LAST },
      option,
    )) as { seq: number } | null;
    await this.ticketEvents.create(
      { data: { ticketId, ...eventRow(actor, last, entry) } },
      option,
    );
    await this.log(actor, 'ticket', ticketId, entry, option);
  }

  /** ระบบเตือนเองตามเวลา ไม่มีผู้ทำและไม่ได้เปลี่ยนข้อมูล จึงไม่ลง audit. */
  async reminded(
    ticketId: string,
    data: Prisma.InputJsonObject,
    at: Date,
    option: Tx,
  ): Promise<void> {
    const last = (await this.ticketEvents.findFirst(
      { where: { ticketId }, ...LAST },
      option,
    )) as { seq: number } | null;
    await this.ticketEvents.create(
      {
        data: {
          ticketId,
          seq: (last?.seq ?? 0) + 1,
          type: 'reminded',
          data,
          createdAt: at,
        },
      },
      option,
    );
  }

  /** audit อย่างเดียว เช่น ความเห็น ซึ่งมีที่แสดงของตัวเอง. */
  async log(
    actor: Principal,
    resourceType: 'call_log' | 'ticket',
    resourceId: string,
    { type, data, audit }: TimelineEntry,
    option: Tx,
  ): Promise<void> {
    await this.audit.record(
      {
        eventType: `coordination.${resourceType}.${type}`,
        companyId: actor.activeCompanyId,
        ...auditActor(actor),
        resourceType,
        resourceId,
        after: { ...audit, ...data },
      },
      option,
    );
  }
}

function eventRow(
  actor: Principal,
  last: { seq: number } | null,
  { type, at, fromStatus, toStatus, data }: TimelineEntry,
) {
  return {
    seq: (last?.seq ?? 0) + 1,
    type,
    actorId: actor.userId,
    fromStatus,
    toStatus,
    data,
    ...(at ? { createdAt: at } : {}),
  };
}
