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
import { FileRegistry } from '../files/file-registry.service';
import type { CallLogStatus } from './call-logs.dto';
import { ContactReader, CUSTOMER } from './contact-reader.service';
import { CallLogRepository } from './coordination.repositories';
import { TicketReader } from './ticket-reader.service';

const NAME = { select: { id: true, name: true } } as const;

const DETAIL = {
  type: { select: { id: true, name: true, requiresResult: true } },
  channel: NAME,
  workType: NAME,
  customer: CUSTOMER,
  ticket: { select: { id: true, status: true } },
} satisfies Prisma.CallLogInclude;

export type CallLogRow = Prisma.CallLogGetPayload<{ include: typeof DETAIL }>;

/** อ่าน Call log หนึ่งใบ — ทุกเส้นทางผ่าน `require` จึงเห็นเฉพาะใบที่มีสิทธิ์. */
@Injectable()
export class CallLogReader {
  constructor(
    private readonly callLogs: CallLogRepository,
    private readonly contacts: ContactReader,
    private readonly tickets: TicketReader,
    private readonly files: FileRegistry,
  ) {}

  visibleWhere(actor: Principal): Prisma.CallLogWhereInput {
    return visibleCallLogsWhere(callLogAccessSubject(actor));
  }

  /** ไม่มีหรือไม่มีสิทธิ์เห็นตอบ 404 เหมือนกัน (SCOPE-03). */
  async require(
    actor: Principal,
    id: string,
    option?: TxOption,
  ): Promise<CallLogRow> {
    const row = (await this.callLogs.findFirst(
      { where: { id, AND: [this.visibleWhere(actor)] }, include: DETAIL },
      option,
    )) as CallLogRow | null;
    if (!row) throw new AppError('NOT_FOUND', 'ไม่พบ Call log ที่ระบุ');
    return row;
  }

  /** ใบที่คนนี้ทำต่อได้: ผู้บันทึกเท่านั้น คนอื่นที่เห็นใบอ่านและใส่ความเห็นได้. */
  async requireOwn(
    actor: Principal,
    id: string,
    option?: TxOption,
  ): Promise<CallLogRow> {
    const row = await this.require(actor, id, option);
    if (row.ownerUserId !== actor.userId)
      throw new AppError('FORBIDDEN', 'ทำได้เฉพาะผู้บันทึก Call log นี้');
    return row;
  }

  /** ค่าที่คนอ่านของทุกช่อง ใช้เทียบก่อนและหลังแก้. */
  async facts(row: CallLogRow, option?: TxOption) {
    return {
      ...(await this.contacts.facts(row, option)),
      channel: row.channel?.name ?? null,
      contacted_at: row.contactedAt.toISOString(),
      appointment_at: row.appointmentAt?.toISOString() ?? null,
      subject: row.subject,
      type: row.type.name,
      work_type: row.workType?.name ?? null,
      result: row.result,
      detail: row.detail,
    };
  }

  async detail(actor: Principal, id: string) {
    const row = await this.require(actor, id);
    const { events, comments, attachments } = (await this.callLogs.findFirst({
      where: { id, companyId: actor.activeCompanyId },
      select: {
        events: { orderBy: { seq: 'asc' } },
        comments: { orderBy: { createdAt: 'asc' } },
        attachments: {
          where: { removedAt: null },
          orderBy: { uploadedAt: 'asc' },
        },
      },
    })) as unknown as Prisma.CallLogGetPayload<{
      select: { events: true; comments: true; attachments: true };
    }>;

    const [people, contact, ticket, files] = await Promise.all([
      this.contacts.peopleOf([
        row.ownerUserId,
        row.saleUserId,
        ...events.map((event) => event.actorId),
        ...comments.map((comment) => comment.authorId),
      ]),
      this.contacts.view(actor, row),
      this.tickets.ofCallLog(actor, row.companyId, id),
      this.files.numbered(row.companyId, attachments),
    ]);
    const nameOf = (userId: string | null) =>
      (userId && people.get(userId)?.displayName) || null;
    const owns = row.ownerUserId === actor.userId;
    const manages = owns && hasPermission(actor, 'calllog.manage');
    const status = row.status as CallLogStatus;

    return {
      id: row.id,
      callLogNo: row.callLogNo,
      status,
      subject: row.subject,
      detail: row.detail,
      type: row.type,
      channel: row.channel,
      workType: row.workType,
      contactedAt: row.contactedAt,
      appointmentAt: row.appointmentAt,
      followUpAt: row.followUpAt,
      closedAt: row.closedAt,
      result: row.result,
      cancelReason: row.cancelReason,
      owner: (row.ownerUserId && people.get(row.ownerUserId)) || null,
      saleName: nameOf(row.saleUserId),
      ...contact,
      /** `id` เป็น null = ผู้ดูเห็นแค่เลขกับสถานะ. */
      ticket,
      files: files.map((file) => ({
        id: file.id,
        fileName: file.fileName,
        fileNo: file.fileNo,
        sizeBytes: file.sizeBytes,
        uploadedAt: file.uploadedAt,
        canRemove:
          manages && status === 'new' && file.uploadedById === actor.userId,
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
        data: event.data,
        createdAt: event.createdAt,
      })),
      canManage: manages && status !== 'cancelled',
      canComment: status !== 'cancelled',
    };
  }
}
