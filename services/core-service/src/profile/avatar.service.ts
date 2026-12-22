import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import {
  AppError,
  AuditWriter,
  auditActor,
  OBJECT_STORAGE,
  Principal,
  PrismaTransactionService,
} from '@request-management/share';
import type { ObjectStorage } from '@request-management/share';
import {
  AVATAR_EXTENSIONS,
  MAX_AVATAR_BYTES,
  sniffAvatarType,
} from './avatar-rules';
import { UserAvatarRepository } from './user-avatar.repository';

interface UploadedFile {
  readonly size: number;
  readonly buffer: Buffer;
}

/** `updated_at` doubles as the picture's version: the screen puts it in the image URL. */
export interface AvatarStatus {
  updated_at: string | null;
}

/**
 * โปรไฟล์ของฉัน — the caller's own profile picture. Every method acts on
 * `actor.userId` and takes no id from the request, so there is no other
 * person's row to reach.
 */
@Injectable()
export class AvatarService {
  constructor(
    private readonly avatars: UserAvatarRepository,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
  ) {}

  async status(actor: Principal): Promise<AvatarStatus> {
    const row = await this.avatars.findUnique({
      where: { userId: actor.userId },
    });
    return { updated_at: row ? row.updatedAt.toISOString() : null };
  }

  async save(
    actor: Principal,
    file: UploadedFile | undefined,
  ): Promise<AvatarStatus> {
    const mimeType = file ? sniffAvatarType(file.buffer) : null;
    const problem = !file
      ? 'ต้องแนบไฟล์รูป'
      : !mimeType
        ? 'ใช้ได้เฉพาะรูป JPG, PNG หรือ WebP'
        : file.size > MAX_AVATAR_BYTES
          ? 'รูปใหญ่เกิน 2 MB'
          : null;
    if (problem || !file || !mimeType) {
      throw new AppError('VALIDATION_FAILED', problem ?? 'ต้องแนบไฟล์รูป', [
        { field: 'file', reason: problem ?? 'required' },
      ]);
    }

    const userId = actor.userId;
    const key = `avatars/${userId}/${randomUUID()}.${AVATAR_EXTENSIONS[mimeType]}`;
    await this.storage.put(key, file.buffer, {
      contentType: mimeType,
      size: file.size,
    });

    let replaced: string | null = null;
    try {
      await this.transactions.execute(async (prisma) => {
        const before = await this.avatars.findUnique(
          { where: { userId } },
          { prisma },
        );
        replaced = before?.storageKey ?? null;
        const data = { storageKey: key, mimeType, sizeBytes: file.size };
        await this.avatars.upsert(
          { where: { userId }, create: { userId, ...data }, update: data },
          { prisma },
        );
        await this.audit.record(
          {
            eventType: 'profile.avatar.updated',
            companyId: actor.activeCompanyId || null,
            ...auditActor(actor),
            resourceType: 'user',
            resourceId: userId,
            after: { mimeType, sizeBytes: file.size },
          },
          { prisma },
        );
      });
    } catch (error) {
      // The row never pointed at it, so nothing else will ever clean it up.
      await this.storage.remove(key).catch(() => undefined);
      throw error;
    }
    // Only after the commit: until then the old object is still the live picture.
    if (replaced) await this.storage.remove(replaced).catch(() => undefined);
    return this.status(actor);
  }

  async open(actor: Principal): Promise<{ stream: Readable; mimeType: string }> {
    const row = await this.avatars.findUnique({
      where: { userId: actor.userId },
    });
    if (!row) throw new AppError('NOT_FOUND', 'ยังไม่มีรูปโปรไฟล์');
    return {
      stream: await this.storage.get(row.storageKey),
      mimeType: row.mimeType,
    };
  }

  /** Removing a picture that is not there is not an error — the screen ends up the same. */
  async remove(actor: Principal): Promise<void> {
    const userId = actor.userId;
    const removed = await this.transactions.execute(async (prisma) => {
      const row = await this.avatars.findUnique(
        { where: { userId } },
        { prisma },
      );
      if (!row) return null;
      await this.avatars.delete({ where: { userId } }, { prisma });
      await this.audit.record(
        {
          eventType: 'profile.avatar.removed',
          companyId: actor.activeCompanyId || null,
          ...auditActor(actor),
          resourceType: 'user',
          resourceId: userId,
          before: { mimeType: row.mimeType, sizeBytes: row.sizeBytes },
        },
        { prisma },
      );
      return row.storageKey;
    });
    if (removed) await this.storage.remove(removed).catch(() => undefined);
  }
}
