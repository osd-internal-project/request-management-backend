import { randomInt } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  AuditWriter,
  RUN_NUMBER_DEFAULT_USED,
  outagePrefixOf,
  type RunNumberDocType,
} from '@request-management/share';
import { NotificationsService } from '../notifications/notifications.service';
import { DocumentNumberRepository } from './document-number.repository';

/** ไม่มี 0/O, 1/I — อ่านออกเสียงหรือพิมพ์ตามแล้วไม่สับสน. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const BANGKOK_OFFSET_MS = 7 * 3600_000;

/** `REQ-OSD-X261222-213305-7K2F` — `X` บอกว่าเป็นเลข default. */
export function defaultNumber(
  docType: RunNumberDocType,
  scopeKey: string,
  companyPrefix: string,
  at: Date,
): string {
  const [day, time] = new Date(at.getTime() + BANGKOK_OFFSET_MS)
    .toISOString()
    .slice(2, 19)
    .replace(/[-:]/g, '')
    .split('T');
  const tail = Array.from(
    { length: 4 },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join('');

  return `${outagePrefixOf(docType, scopeKey)}-${companyPrefix}-X${day}-${time}-${tail}`;
}

/**
 * ทำให้เลข default มองเห็นได้: audit ทุกเลข และแจ้งผู้ดูแลครั้งแรกของรอบที่ล่ม.
 * ทั้งสองอย่างล้มได้โดยเอกสารยังสร้างต่อ.
 */
@Injectable()
export class RunNumberOutageService {
  private readonly logger = new Logger(RunNumberOutageService.name);
  /** บริษัทที่แจ้งไปแล้วในรอบที่ล่มอยู่. */
  private readonly notified = new Set<string>();

  constructor(
    private readonly documents: DocumentNumberRepository,
    private readonly audit: AuditWriter,
    private readonly notifications: NotificationsService,
  ) {}

  async used(input: {
    companyId: string;
    docType: RunNumberDocType;
    scopeKey: string;
    number: string;
    reason: string;
  }): Promise<void> {
    const { companyId, ...after } = input;
    this.logger.error(`default number ${input.number}: ${input.reason}`);
    await this.audit.record({
      eventType: RUN_NUMBER_DEFAULT_USED,
      companyId,
      actorUsername: 'run-number-client',
      resourceType: 'run_number',
      resourceId: input.number,
      after,
    });

    if (this.notified.has(companyId)) return;
    this.notified.add(companyId);
    await this.notify(companyId, input.number).catch((error: unknown) =>
      this.logger.warn(`outage notice failed: ${String(error)}`),
    );
  }

  /** ออกเลขจริงได้แล้ว — ล่มครั้งหน้าต้องแจ้งใหม่. */
  recovered(): void {
    this.notified.clear();
  }

  private async notify(companyId: string, number: string): Promise<void> {
    for (const userId of await this.documents.managersOf(companyId)) {
      await this.notifications.runNumberOutage(userId, companyId, number);
    }
  }
}
