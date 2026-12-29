import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AppError,
  OBJECT_STORAGE,
  Principal,
  PrismaTransactionService,
} from '@request-management/share';
import type { ObjectStorage } from '@request-management/share';
import {
  FileRegistry,
  type StoredUpload,
} from '../files/file-registry.service';
import { safeFileName } from '../requests/attachments.service';
import {
  attachmentProblems,
  mimeTypeOf,
  type IncomingFile,
} from './attachment-rules';
import { CallLogReader } from './call-log-reader.service';
import { CallLogsService } from './call-logs.service';
import { CallLogAttachmentRepository } from './coordination.repositories';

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
  private readonly logger = new Logger(CallLogAttachmentsService.name);

  constructor(
    private readonly files: CallLogAttachmentRepository,
    private readonly reader: CallLogReader,
    private readonly callLogs: CallLogsService,
    private readonly registry: FileRegistry,
    private readonly transactions: PrismaTransactionService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async add(actor: Principal, id: string, incoming: readonly IncomingFile[]) {
    const row = await this.reader.requireOwn(actor, id);
    if (row.status === 'cancelled')
      throw new AppError('CONFLICT', 'ยกเลิกแล้ว จึงแนบไฟล์ไม่ได้');
    if (!incoming.length) throw refused('เลือกไฟล์ก่อน', 'required');
    const uploads = incoming.map((file) => ({
      originalname: safeFileName(file.originalname),
      size: file.size,
      buffer: file.buffer,
    }));
    const existing = (await this.files.findMany({
      where: { callLogId: id, removedAt: null },
      select: { fileName: true },
    })) as { fileName: string }[];
    const problems = attachmentProblems(
      uploads,
      existing.map((file) => file.fileName),
    );
    if (problems.length) throw refused(problems.join(' · '), 'refused');

    const storedKeys: string[] = [];
    try {
      const stored: StoredUpload[] = [];
      for (const file of uploads) {
        const storageKey = `call-logs/${id}/${randomUUID()}/${file.originalname}`;
        storedKeys.push(storageKey);
        stored.push(
          await this.registry.store(this.storage, {
            companyId: row.companyId,
            group: 'CALL_LOG',
            sourceId: id,
            storageKey,
            fileName: file.originalname,
            mimeType: mimeTypeOf(file) ?? 'application/octet-stream',
            content: file.buffer,
            uploadedBy: actor.userId,
          }),
        );
      }
      await this.transactions.execute(async (prisma) => {
        const option = { prisma };
        await this.callLogs.move(actor, row, {}, option);
        for (const file of stored) await this.registry.register(file, option);
        await this.files.createMany(
          {
            data: stored.map((file) => ({
              callLogId: id,
              fileName: file.fileName,
              mimeType: file.mimeType,
              sizeBytes: file.sizeBytes,
              storageKey: file.storageKey,
              uploadedById: actor.userId,
            })),
          },
          option,
        );
        await this.callLogs.record(actor, id, 'files_added', option, {
          data: { names: stored.map((file) => file.fileName) },
          audit: { fileNos: stored.map((file) => file.fileNo) },
        });
      });
    } catch (error) {
      await this.discard(storedKeys);
      throw error;
    }
    return this.reader.detail(actor, id);
  }

  async download(
    actor: Principal,
    id: string,
    fileId: string,
  ): Promise<{ file: FileRow; stream: Readable }> {
    await this.reader.require(actor, id);
    const file = await this.requireFile(id, fileId);
    return { file, stream: await this.storage.get(file.storageKey) };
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
      await this.callLogs.record(actor, id, 'file_removed', option, {
        data: { names: [file.fileName] },
        audit: { fileNo },
      });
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

  /** ไฟล์ที่ไม่มีแถวชี้ถึงต้องไม่ค้างในที่เก็บ. ลบไม่สำเร็จไม่กลบข้อผิดพลาดแรก. */
  private async discard(storageKeys: readonly string[]): Promise<void> {
    for (const key of storageKeys) {
      await this.storage
        .remove(key)
        .catch((error: unknown) =>
          this.logger.error(`ลบไฟล์ไม่สำเร็จ: ${key} ${String(error)}`),
        );
    }
  }
}

const refused = (message: string, reason: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field: 'files', reason }]);
