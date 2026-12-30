import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError, OBJECT_STORAGE } from '@request-management/share';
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
import type { Tx } from './coordination-timeline.service';

export interface FileOwner {
  readonly companyId: string;
  readonly group: 'CALL_LOG' | 'TICKET';
  readonly sourceId: string;
  readonly uploadedBy: string;
}

const FOLDER = { CALL_LOG: 'call-logs', TICKET: 'tickets' } as const;

const refused = (message: string, reason: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field: 'files', reason }]);

/** ตรวจ เก็บ และลงทะเบียนไฟล์ของ Call log และ Ticket. */
@Injectable()
export class CoordinationFilesService {
  private readonly logger = new Logger(CoordinationFilesService.name);

  constructor(
    private readonly registry: FileRegistry,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /**
   * `save` ทำงานหลังลงทะเบียนทุกไฟล์ ใน transaction ของ `transact`.
   * พลาดตรงไหนก็ตาม ไฟล์ที่เก็บไปแล้วถูกเอาออก.
   */
  async add(
    owner: FileOwner,
    incoming: readonly IncomingFile[],
    existingNames: readonly string[],
    transact: (
      stored: readonly StoredUpload[],
      register: (option: Tx) => Promise<void>,
    ) => Promise<void>,
  ): Promise<void> {
    if (!incoming.length) throw refused('เลือกไฟล์ก่อน', 'required');
    const uploads = incoming.map((file) => ({
      originalname: safeFileName(file.originalname),
      size: file.size,
      buffer: file.buffer,
    }));
    const problems = attachmentProblems(uploads, existingNames);
    if (problems.length) throw refused(problems.join(' · '), 'refused');

    const { group, sourceId } = owner;
    const keys: string[] = [];
    try {
      const stored: StoredUpload[] = [];
      for (const file of uploads) {
        const storageKey = `${FOLDER[group]}/${sourceId}/${randomUUID()}/${file.originalname}`;
        keys.push(storageKey);
        stored.push(
          await this.registry.store(this.storage, {
            ...owner,
            storageKey,
            fileName: file.originalname,
            mimeType: mimeTypeOf(file) ?? 'application/octet-stream',
            content: file.buffer,
          }),
        );
      }
      await transact(stored, async (option) => {
        for (const file of stored) await this.registry.register(file, option);
      });
    } catch (error) {
      await this.discard(keys);
      throw error;
    }
  }

  read(storageKey: string) {
    return this.storage.get(storageKey);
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

/** แถวไฟล์ของโมดูล จากไฟล์ที่เก็บแล้ว. */
export const fileRow = (file: StoredUpload, uploadedById: string) => ({
  fileName: file.fileName,
  mimeType: file.mimeType,
  sizeBytes: file.sizeBytes,
  storageKey: file.storageKey,
  uploadedById,
});
