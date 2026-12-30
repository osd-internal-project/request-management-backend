import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  AppError,
  Principal,
  PrismaTransactionService,
} from '@request-management/share';
import {
  FileRegistry,
  type StoredUpload,
} from '../files/file-registry.service';
import type { IncomingFile } from './attachment-rules';
import {
  CoordinationFilesService,
  fileRow,
} from './coordination-files.service';
import { CoordinationTimeline, type Tx } from './coordination-timeline.service';
import {
  CallLogAttachmentRepository,
  TicketAttachmentRepository,
  TicketRepository,
  TicketWorkLogRepository,
} from './coordination.repositories';
import { TicketReader } from './ticket-reader.service';
import { CLOSED_STATUSES, type TicketStatus } from './ticket-rules';
import type { AttachTicketFilesDto, FilePurpose } from './tickets.dto';
import { TicketsService } from './tickets.service';

interface FileRow {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  uploadedById: string;
}

/** ส่วนไหนของใบ ต้องทำขั้นตอนไหนได้จึงแนบได้. */
const NEEDS = {
  request: 'attach',
  result: 'report',
  closing: 'complete',
} as const satisfies Record<FilePurpose, string>;

/**
 * ไฟล์ของ Ticket. แนบตามส่วนที่คนนั้นแก้ได้ ลบได้เฉพาะไฟล์ที่ตัวเองแนบจนกว่างานจะจบ
 * การลบคือซ่อน แถวและไฟล์จริงยังอยู่.
 */
@Injectable()
export class TicketAttachmentsService {
  constructor(
    private readonly files: TicketAttachmentRepository,
    private readonly callLogFiles: CallLogAttachmentRepository,
    private readonly workLogs: TicketWorkLogRepository,
    private readonly ticketRows: TicketRepository,
    private readonly reader: TicketReader,
    private readonly tickets: TicketsService,
    private readonly storage: CoordinationFilesService,
    private readonly registry: FileRegistry,
    private readonly timeline: CoordinationTimeline,
    private readonly transactions: PrismaTransactionService,
  ) {}

  async add(
    actor: Principal,
    id: string,
    { purpose, work_log_id: workLogId }: AttachTicketFilesDto,
    incoming: readonly IncomingFile[],
  ) {
    const row = await this.reader.requireAction(actor, id, NEEDS[purpose]);
    if (workLogId) await this.requireOwnWorkLog(actor, id, purpose, workLogId);
    const part = { purpose, workLogId: workLogId ?? null };
    // ตอนปิดงานเทียบชื่อกับทุกไฟล์ในใบ ส่วนอื่นเทียบในส่วนเดียวกัน
    const names = await this.namesIn(id, purpose === 'closing' ? {} : part);

    await this.storage.add(
      {
        companyId: row.companyId,
        group: 'TICKET',
        sourceId: id,
        uploadedBy: actor.userId,
      },
      incoming,
      names,
      (stored, register) =>
        this.transactions.execute(async (prisma) => {
          const option = { prisma };
          await this.tickets.move(actor, row, {}, option);
          await register(option);
          await this.insert(actor, id, part, stored, option);
        }),
    );
    return this.reader.detail(actor, id);
  }

  /** ชื่อไฟล์ในส่วน "งาน" ของ Ticket ที่เปิดจาก Call log และยังไม่จบ. */
  async namesForCallLog(ticket: { id: string; status: string }) {
    return CLOSED_STATUSES.includes(ticket.status as TicketStatus)
      ? []
      : this.namesIn(ticket.id, { purpose: 'request' });
  }

  /** ไฟล์ที่แนบกับ Call log หลังเปิด Ticket ไปที่ Ticket ด้วยจนกว่างานจะจบ. */
  async addFromCallLog(
    actor: Principal,
    ticketId: string,
    stored: readonly StoredUpload[],
    option: Tx,
  ): Promise<void> {
    const { count } = await this.ticketRows.updateMany(
      {
        where: {
          id: ticketId,
          companyId: actor.activeCompanyId,
          status: { notIn: [...CLOSED_STATUSES] },
        },
        data: { updatedBy: actor.userId },
      },
      option,
    );
    if (count)
      await this.insert(
        actor,
        ticketId,
        { purpose: 'request', workLogId: null },
        stored,
        option,
      );
  }

  async download(
    actor: Principal,
    id: string,
    fileId: string,
  ): Promise<{ file: FileRow; stream: Readable }> {
    await this.reader.require(actor, id);
    const file = await this.requireFile(id, fileId);
    return { file, stream: await this.storage.read(file.storageKey) };
  }

  async remove(actor: Principal, id: string, fileId: string) {
    const row = await this.reader.require(actor, id);
    const file = await this.requireFile(id, fileId);
    if (file.uploadedById !== actor.userId)
      throw new AppError('FORBIDDEN', 'ลบได้เฉพาะไฟล์ที่คุณแนบ');
    if (CLOSED_STATUSES.includes(row.status as TicketStatus))
      throw new AppError('FORBIDDEN', 'งานจบแล้ว จึงลบไฟล์ไม่ได้');

    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.tickets.move(actor, row, {}, option);
      const { count } = await this.files.updateMany(
        {
          where: { id: fileId, ticketId: id, removedAt: null },
          data: { removedAt: new Date(), removedBy: actor.userId },
        },
        option,
      );
      if (!count) return;
      // ไฟล์ที่มาจาก Call log ยังอยู่ที่ Call log จึงยังไม่ถือว่าลบ
      const shared = await this.callLogFiles.count(
        { where: { storageKey: file.storageKey, removedAt: null } },
        option,
      );
      const fileNo = shared
        ? null
        : await this.registry.markDeleted(
            row.companyId,
            file.storageKey,
            option,
          );
      await this.timeline.ticket(
        actor,
        id,
        {
          type: 'file_removed',
          data: { names: [file.fileName] },
          audit: { fileId, fileNo },
        },
        option,
      );
    });
    return this.reader.detail(actor, id);
  }

  private async insert(
    actor: Principal,
    ticketId: string,
    part: { purpose: FilePurpose; workLogId: string | null },
    stored: readonly StoredUpload[],
    option: Tx,
  ): Promise<void> {
    await this.files.createMany(
      {
        data: stored.map((file) => ({
          ...fileRow(file, actor.userId),
          ...part,
          ticketId,
        })),
      },
      option,
    );
    await this.timeline.ticket(
      actor,
      ticketId,
      {
        type: 'files_added',
        data: { names: stored.map((file) => file.fileName) },
        audit: { fileNos: stored.map((file) => file.fileNo), ...part },
      },
      option,
    );
  }

  private async namesIn(
    ticketId: string,
    part: { purpose?: string; workLogId?: string | null },
  ): Promise<string[]> {
    const rows = (await this.files.findMany({
      where: { ticketId, removedAt: null, ...part },
      select: { fileName: true },
    })) as { fileName: string }[];
    return rows.map((file) => file.fileName);
  }

  private async requireOwnWorkLog(
    actor: Principal,
    ticketId: string,
    purpose: FilePurpose,
    id: string,
  ): Promise<void> {
    const mine =
      purpose === 'result' &&
      (await this.workLogs.count({
        where: { id, ticketId, userId: actor.userId },
      }));
    if (!mine) throw new AppError('NOT_FOUND', 'ไม่พบ Work Log ที่ระบุ');
  }

  private async requireFile(id: string, fileId: string): Promise<FileRow> {
    const file = (await this.files.findFirst({
      where: { id: fileId, ticketId: id, removedAt: null },
    })) as FileRow | null;
    if (!file) throw new AppError('NOT_FOUND', 'ไม่พบไฟล์ที่ระบุ');
    return file;
  }
}
