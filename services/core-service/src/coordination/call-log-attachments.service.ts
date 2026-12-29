import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  AppError,
  Principal,
  PrismaTransactionService,
} from '@request-management/share';
import { FileRegistry } from '../files/file-registry.service';
import type { IncomingFile } from './attachment-rules';
import { CallLogReader } from './call-log-reader.service';
import { CallLogsService } from './call-logs.service';
import {
  CoordinationFilesService,
  fileRow,
} from './coordination-files.service';
import { CallLogAttachmentRepository } from './coordination.repositories';
import { TicketAttachmentsService } from './ticket-attachments.service';

interface FileRow {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  uploadedById: string;
}

/**
 * ไฟล์ของ Call log. ผู้บันทึกแนบได้ทุกสถานะยกเว้นยกเลิก ลบได้เฉพาะไฟล์ที่ตัวเองแนบ
 * จนกว่าจะปิด การลบคือซ่อน แถวและไฟล์จริงยังอยู่.
 */
@Injectable()
export class CallLogAttachmentsService {
  constructor(
    private readonly files: CallLogAttachmentRepository,
    private readonly reader: CallLogReader,
    private readonly callLogs: CallLogsService,
    private readonly ticketFiles: TicketAttachmentsService,
    private readonly storage: CoordinationFilesService,
    private readonly registry: FileRegistry,
    private readonly transactions: PrismaTransactionService,
  ) {}

  async add(actor: Principal, id: string, incoming: readonly IncomingFile[]) {
    const row = await this.reader.requireOwn(actor, id);
    if (row.status === 'cancelled')
      throw new AppError('CONFLICT', 'ยกเลิกแล้ว จึงแนบไฟล์ไม่ได้');
    const existing = (await this.files.findMany({
      where: { callLogId: id, removedAt: null },
      select: { fileName: true },
    })) as { fileName: string }[];
    const { ticket } = row;
    const names = [
      ...existing.map((file) => file.fileName),
      ...(ticket ? await this.ticketFiles.namesForCallLog(ticket) : []),
    ];

    await this.storage.add(
      {
        companyId: row.companyId,
        group: 'CALL_LOG',
        sourceId: id,
        uploadedBy: actor.userId,
      },
      incoming,
      names,
      (stored, register) =>
        this.transactions.execute(async (prisma) => {
          const option = { prisma };
          await this.callLogs.move(actor, row, {}, option);
          await register(option);
          await this.files.createMany(
            {
              data: stored.map((file) => ({
                ...fileRow(file, actor.userId),
                callLogId: id,
              })),
            },
            option,
          );
          await this.callLogs.record(
            actor,
            id,
            {
              type: 'files_added',
              data: { names: stored.map((file) => file.fileName) },
              audit: { fileNos: stored.map((file) => file.fileNo) },
            },
            option,
          );
          if (ticket)
            await this.ticketFiles.addFromCallLog(
              actor,
              ticket.id,
              stored,
              option,
            );
        }),
    );
    return this.reader.detail(actor, id);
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
    const row = await this.reader.requireOwn(actor, id);
    const file = await this.requireFile(id, fileId);
    if (file.uploadedById !== actor.userId)
      throw new AppError('FORBIDDEN', 'ลบได้เฉพาะไฟล์ที่คุณแนบ');
    if (row.status !== 'new')
      throw new AppError('FORBIDDEN', 'ปิดแล้ว จึงลบไฟล์ไม่ได้');

    await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.callLogs.move(actor, row, {}, option);
      const { count } = await this.files.updateMany(
        {
          where: { id: fileId, callLogId: id, removedAt: null },
          data: { removedAt: new Date(), removedBy: actor.userId },
        },
        option,
      );
      if (!count) return;
      const fileNo = await this.registry.markDeleted(
        row.companyId,
        file.storageKey,
        option,
      );
      await this.callLogs.record(
        actor,
        id,
        {
          type: 'file_removed',
          data: { names: [file.fileName] },
          audit: { fileNo },
        },
        option,
      );
    });
    return this.reader.detail(actor, id);
  }

  private async requireFile(id: string, fileId: string): Promise<FileRow> {
    const file = (await this.files.findFirst({
      where: { id: fileId, callLogId: id, removedAt: null },
    })) as FileRow | null;
    if (!file) throw new AppError('NOT_FOUND', 'ไม่พบไฟล์ที่ระบุ');
    return file;
  }
}
