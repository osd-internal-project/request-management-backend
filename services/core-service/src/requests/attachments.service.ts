import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AppError,
  AuditWriter,
  auditActor,
  OBJECT_STORAGE,
} from '@request-management/share';
import type { ObjectStorage, Principal } from '@request-management/share';
import type { RequestAttachment } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { FileRegistry } from '../files/file-registry.service';
import type { CaseWithSteps } from '../approvals/approval-case.repository';
import { AttachmentRepository } from './attachment.repository';
import { RequestsService, restartOf } from './requests.service';
import { REQUESTER_LIVE_EDIT, type EditSide } from './request-edits';
import type { RequestWithType } from './request.repository';
import { assertKnownDocCode } from './submit-rules';

/** Rows written before file storage existed carry this prefix and no bytes. */
const PENDING_PREFIX = 'pending://';

export interface UploadedFile {
  readonly originalname: string;
  readonly mimetype: string;
  readonly size: number;
  readonly buffer: Buffer;
}

/** เอกสารที่เพิ่งแนบ พร้อมเลขไฟล์ — `null` เมื่อยังไม่ตั้งรูปแบบเลข. */
export type NumberedAttachment = RequestAttachment & {
  readonly fileNo: string | null;
};

export interface AttachmentDownload {
  readonly attachment: RequestAttachment;
  readonly stream: Readable;
}

/** REQ-03 — the bytes behind a request's documents, kept in object storage. */
@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(
    private readonly requests: RequestsService,
    private readonly attachments: AttachmentRepository,
    private readonly audit: AuditWriter,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly registry: FileRegistry,
  ) {}

  /** REQ-03 — the requester's document, filed under one of the type's codes. */
  async upload(
    id: string,
    file: UploadedFile | undefined,
    docCode: string | undefined,
    actor: Principal,
  ): Promise<NumberedAttachment> {
    const bytes = requireFile(file);
    const found = await this.requests.requireEditableOwn(
      id,
      actor,
      'แนบเอกสาร',
    );
    assertKnownDocCode(await this.requests.attachableDocs(found), docCode);

    return this.store(found, bytes, docCode ?? null, actor, {
      side: 'requester',
      announce: REQUESTER_LIVE_EDIT.includes(found.status),
    });
  }

  /**
   * A file of the work itself, attached by whoever carries it (14 ธ.ค. 2569). No doc
   * code: those are the requester's checklist. The requester hears of one added after
   * the work was reported done.
   */
  async uploadWork(
    id: string,
    file: UploadedFile | undefined,
    actor: Principal,
  ): Promise<NumberedAttachment> {
    const bytes = requireFile(file);
    const found = await this.requests.requireWorkEditable(
      id,
      actor,
      'แนบเอกสารผลงาน',
    );

    return this.store(found, bytes, null, actor, {
      side: 'receiver',
      announce: found.status === 'completed',
    });
  }

  /**
   * Stores the file, then records it. The row is written only after the bytes
   * are safe, so a row always has a file; a failed write removes the object.
   */
  private async store(
    found: RequestWithType,
    file: UploadedFile,
    docCode: string | null,
    actor: Principal,
    rule: { side: EditSide; announce: boolean },
  ): Promise<NumberedAttachment> {
    const round = await this.requests.planFileRound(found);
    const attachmentId = randomUUID();
    const fileName = safeFileName(file.originalname);
    const mimeType = file.mimetype || 'application/octet-stream';
    const storageKey = `requests/${found.id}/${attachmentId}/${fileName}`;
    const stored = await this.registry.store(this.storage, {
      companyId: found.companyId,
      group: 'REQUEST',
      sourceId: found.id,
      storageKey,
      fileName,
      mimeType,
      content: file.buffer,
      uploadedBy: actor.userId,
    });
    const { fileNo } = stored;

    let attachment: RequestAttachment;
    let opened: CaseWithSteps | null;
    try {
      ({ result: attachment, opened } = await this.requests.withRound(
        round,
        actor,
        async (prisma) => {
          const created = await this.attachments.create(
            {
              data: {
                id: attachmentId,
                requestId: found.id,
                docCode,
                fileName,
                mimeType,
                sizeBytes: file.size,
                storageKey,
                uploadedById: actor.userId,
              },
            },
            { prisma },
          );
          await this.registry.register(stored, { prisma });

          await this.audit.record(
            {
              eventType: 'request.attachment.added',
              companyId: found.companyId,
              ...auditActor(actor),
              resourceType: 'request_attachment',
              resourceId: created.id,
              after: {
                requestId: found.id,
                docCode,
                fileName,
                fileNo,
                sizeBytes: file.size,
              },
            },
            { prisma },
          );
          if (found.status !== 'draft') {
            await this.requests.recordEdit(prisma, found, actor, rule.side, {
              files_added: [fileName],
              ...restartOf(round),
            });
          }

          return created;
        },
      ));
    } catch (error) {
      await this.discard(storageKey);
      throw error;
    }
    const summary = `แนบไฟล์ ${fileName}`;
    if (round) {
      await this.requests.announceRound(round, opened, actor, summary);
    } else if (rule.announce) {
      await this.requests.announceEdit(found, actor, rule.side, summary);
    }
    return { ...attachment, fileNo };
  }

  /** Readable by anyone who may open the request; 404 otherwise (SCOPE-03). */
  async download(
    id: string,
    attachmentId: string,
    actor: Principal,
  ): Promise<AttachmentDownload> {
    const request = await this.requests.findOne(id, actor);
    const attachment = request.attachments.find(
      (row) => row.id === attachmentId && !row.deletedAt,
    );

    if (!attachment) {
      throw new AppError('NOT_FOUND', 'ไม่พบเอกสารแนบที่ระบุ');
    }

    if (attachment.storageKey.startsWith(PENDING_PREFIX)) {
      throw new AppError(
        'ATTACHMENT_NO_FILE',
        'เอกสารนี้บันทึกไว้ก่อนเปิดใช้การเก็บไฟล์ จึงไม่มีไฟล์ให้ดาวน์โหลด',
      );
    }

    return {
      attachment,
      stream: await this.storage.get(attachment.storageKey),
    };
  }

  private async discard(storageKey: string): Promise<void> {
    try {
      await this.storage.remove(storageKey);
    } catch (error) {
      this.logger.error(
        `ลบไฟล์ที่ไม่มีแถวอ้างอิงไม่สำเร็จ: ${storageKey}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

/** Keeps Thai and other letters; drops path separators and control characters. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  return (cleaned || 'file').slice(0, 255);
}

function requireFile(file: UploadedFile | undefined): UploadedFile {
  if (!file) {
    throw new AppError('VALIDATION_FAILED', 'กรุณาเลือกไฟล์', [
      { field: 'file', reason: 'required' },
    ]);
  }
  return file;
}
