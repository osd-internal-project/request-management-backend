import { Injectable } from '@nestjs/common';
import { AppError, FILE_DOC_TYPE } from '@request-management/share';
import type { Prisma } from '@prisma/client';
import { RunNumberClient } from '../run-number/run-number.client';
import { StoredFileRepository } from './stored-file.repository';

export interface FileToRegister {
  readonly companyId: string;
  /** `null` จาก `issue` = กลุ่มนี้ยังไม่ตั้งรูปแบบ จึงไม่ลงทะเบียน. */
  readonly fileNo: string | null;
  readonly storageKey: string;
  readonly fileName: string;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  /** รหัสกลุ่มใน `RUN_NUMBER_GROUPS`. */
  readonly sourceType: string;
  readonly sourceId: string;
  readonly uploadedBy: string | null;
}

/**
 * เลขรันของไฟล์แนบ — ไฟล์จริงหนึ่งไฟล์หนึ่งเลข (docs/architecture/run-number.md).
 * ลำดับที่ทุกจุดแนบต้องใช้: ตรวจไฟล์ → `issue` → `storage.put` →
 * `register` ใน transaction เดียวกับแถวไฟล์.
 */
@Injectable()
export class FileRegistry {
  constructor(
    private readonly runNumbers: RunNumberClient,
    private readonly files: StoredFileRepository,
  ) {}

  /** `fileId` สุ่มใหม่ต่อไฟล์ การลองซ้ำของไฟล์เดิมจึงได้เลขเดิม. */
  async issue(
    companyId: string,
    group: string,
    fileId: string,
  ): Promise<string | null> {
    try {
      return await this.runNumbers.issueUnused(
        {
          companyId,
          docType: FILE_DOC_TYPE,
          scopeKey: group,
          idempotencyKey: `file:${fileId}`,
        },
        async (fileNo) =>
          (await this.files.count({ where: { companyId, fileNo } })) > 0,
      );
    } catch (error) {
      // แนบไฟล์ได้ตามปกติแม้ยังไม่มีใครตั้งรูปแบบ ปัญหาอื่นต้องเห็นเป็น error
      if (
        error instanceof AppError &&
        error.code === 'RUN_NUMBER_NOT_CONFIGURED'
      ) {
        return null;
      }
      throw error;
    }
  }

  async register(
    prisma: Prisma.TransactionClient,
    file: FileToRegister,
  ): Promise<void> {
    const { fileNo } = file;
    if (!fileNo) return;
    await this.files.create(
      { data: { ...file, fileNo, uploadedAt: new Date() } },
      { prisma },
    );
  }
}
