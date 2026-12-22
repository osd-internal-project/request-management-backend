import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AppError, FILE_DOC_TYPE } from '@request-management/share';
import type { ObjectStorage, TxOption } from '@request-management/share';
import { RunNumberClient } from '../run-number/run-number.client';
import { StoredFileRepository } from './stored-file.repository';

export interface NewFile {
  readonly companyId: string;
  /** รหัสกลุ่มใน `RUN_NUMBER_GROUPS`. */
  readonly group: string;
  /** id ของเอกสารเจ้าของไฟล์. */
  readonly sourceId: string;
  readonly storageKey: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly content: Buffer;
  /** `null` = ระบบเป็นคนเก็บ. */
  readonly uploadedBy: string | null;
}

/** ไฟล์ที่อยู่ใน storage แล้ว รอลงทะเบียนพร้อมแถวไฟล์ของโมดูล. */
export type StoredUpload = Omit<NewFile, 'content'> & {
  readonly sizeBytes: number;
  /** `null` = กลุ่มนี้ยังไม่ตั้งรูปแบบ จึงไม่ลงทะเบียน. */
  readonly fileNo: string | null;
};

/** ตารางที่ไฟล์จริงหนึ่งไฟล์มีหลายแถวใช้ร่วมกันได้. */
export type SharedFileTable =
  | 'projectDesignFile'
  | 'projectSoftwareDocument'
  | 'solutionFile'
  | 'solutionPartnerQuote'
  | 'contentFile';

/**
 * เลขรันของไฟล์แนบ — ไฟล์จริงหนึ่งไฟล์หนึ่งเลข (docs/architecture/run-number.md).
 * ทุกจุดแนบ: ตรวจไฟล์ → `store` → `register` ใน transaction เดียวกับแถวไฟล์.
 */
@Injectable()
export class FileRegistry {
  private readonly logger = new Logger(FileRegistry.name);

  constructor(
    private readonly runNumbers: RunNumberClient,
    private readonly files: StoredFileRepository,
  ) {}

  /**
   * ขอเลขแล้วเก็บไฟล์. ขอเลขก่อน เพราะขอไม่ได้ต้องไม่เหลือไฟล์ค้างใน storage.
   * `numberOptional` สำหรับไฟล์ที่ไม่มีใครส่งซ้ำให้ได้ (LINE, ฉบับลงนาม):
   * เก็บไฟล์ไว้ก่อนแม้ขอเลขไม่ได้.
   */
  async store(
    storage: ObjectStorage,
    file: NewFile,
    options: { numberOptional?: boolean } = {},
  ): Promise<StoredUpload> {
    const { content, ...rest } = file;
    const fileNo = await this.issue(file.companyId, file.group).catch(
      (error: unknown) => {
        if (!options.numberOptional) throw error;
        this.logger.error(`${file.storageKey} has no number: ${String(error)}`);
        return null;
      },
    );
    await storage.put(file.storageKey, content, {
      contentType: file.mimeType,
      size: content.length,
    });
    return { ...rest, sizeBytes: content.length, fileNo };
  }

  async register(file: StoredUpload, option?: TxOption): Promise<void> {
    const { group, fileNo, ...rest } = file;
    if (!fileNo) return;
    await this.files.create(
      {
        data: { ...rest, fileNo, sourceType: group, uploadedAt: new Date() },
      },
      option,
    );
  }

  /** เลขตาม `storageKey` — query เดียวต่อหน้า. */
  async numbersOf(
    companyId: string,
    storageKeys: readonly (string | null | undefined)[],
  ): Promise<ReadonlyMap<string | null | undefined, string>> {
    const keys = [...new Set(storageKeys)].filter((key): key is string =>
      Boolean(key),
    );
    if (!keys.length) return new Map();
    return this.files.numbersOf(companyId, keys);
  }

  /** แถวไฟล์สำหรับหน้าจอ: เติม `fileNo` และเอา `storageKey` ออก. */
  async numbered<T extends { storageKey: string | null }>(
    companyId: string,
    rows: readonly T[],
  ): Promise<(Omit<T, 'storageKey'> & { fileNo: string | null })[]> {
    const numbers = await this.numbersOf(
      companyId,
      rows.map((row) => row.storageKey),
    );
    return rows.map(({ storageKey, ...row }) => ({
      ...row,
      fileNo: numbers.get(storageKey) ?? null,
    }));
  }

  /**
   * เรียกหลังลบแถวไฟล์แล้ว คืนเลขของไฟล์ไว้ลง audit. แถวทะเบียนยังอยู่ เลขจึงไม่ถูกใช้ซ้ำ.
   * `sharedIn` = ตารางที่อาจมีแถวอื่นใช้ไฟล์เดียวกัน ยังมีคนใช้อยู่จะไม่ถือว่าลบ.
   */
  async markDeleted(
    companyId: string,
    storageKey: string | null | undefined,
    option: TxOption & { sharedIn?: SharedFileTable } = {},
  ): Promise<string | null> {
    if (!storageKey) return null;
    const { sharedIn, ...tx } = option;
    if (
      sharedIn &&
      (await this.files.stillUsed(sharedIn, companyId, storageKey, tx))
    ) {
      return (
        (await this.numbersOf(companyId, [storageKey])).get(storageKey) ?? null
      );
    }
    return this.files.markDeleted(companyId, storageKey, tx);
  }

  private async issue(
    companyId: string,
    group: string,
  ): Promise<string | null> {
    try {
      return await this.runNumbers.issueUnused(
        {
          companyId,
          docType: FILE_DOC_TYPE,
          scopeKey: group,
          idempotencyKey: `file:${randomUUID()}`,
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
}
