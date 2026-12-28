import { Injectable } from '@nestjs/common';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
  TxOption,
} from '@request-management/share';
import type { SharedFileTable } from './file-registry.service';
import { fileNumbersOf, markFileDeleted } from './stored-files';

interface Counted {
  count(args: { where: Record<string, unknown> }): Promise<number>;
}

@Injectable()
export class StoredFileRepository extends BaseRepository<
  PrismaService['storedFile']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.storedFile;
  }

  numbersOf(companyId: string, storageKeys: readonly string[]) {
    return fileNumbersOf(this.prisma, companyId, storageKeys);
  }

  markDeleted(companyId: string, storageKey: string, option?: TxOption) {
    return markFileDeleted(
      option?.prisma ?? this.prisma,
      companyId,
      storageKey,
    );
  }

  /** ยังมีแถวที่ไม่ถูกลบใช้ไฟล์นี้อยู่ไหม — แบบหรือ Solution เวอร์ชันอื่น, content ที่คัดลอก. */
  async stillUsed(
    table: SharedFileTable,
    companyId: string,
    storageKey: string,
    option?: TxOption,
  ): Promise<boolean> {
    const client = option?.prisma ?? this.prisma;
    const rows = client[table] as unknown as Counted;
    const removed = table === 'contentFile' ? 'removedAt' : 'deletedAt';

    return (
      (await rows.count({
        where: { companyId, storageKey, [removed]: null },
      })) > 0
    );
  }
}
