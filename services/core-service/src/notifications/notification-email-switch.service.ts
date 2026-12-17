import { Injectable } from '@nestjs/common';
import {
  AppError,
  auditActor,
  AuditWriter,
  PrismaTransactionService,
  resolveTargetCompany,
} from '@request-management/share';
import type { Principal } from '@request-management/share';
import { NOTIFICATION_TEMPLATES } from './notification-templates';
import { NotificationTransport } from './notification-transport';

export interface NotificationEmailSwitchView {
  /** False while the server has no mail settings: a switch on sends nothing yet. */
  delivery_available: boolean;
  /** Events whose email is on; every other event is off. */
  enabled_event_types: string[];
  /** Events that carry a switch — the digest follows the items inside it. */
  switchable_event_types: string[];
}

const SWITCHABLE = NOTIFICATION_TEMPLATES.map(
  (definition) => definition.eventType,
).filter((eventType) => eventType !== 'notification.digest');

/**
 * The admin's email switch per notification event, per company. Off unless a
 * row says on; read at send time by `NotificationsService.emailEnabledEvents`.
 */
@Injectable()
export class NotificationEmailSwitchService {
  constructor(
    private readonly tx: PrismaTransactionService,
    private readonly audit: AuditWriter,
    private readonly email: NotificationTransport,
  ) {}

  async view(
    actor: Principal,
    companyId?: string,
  ): Promise<NotificationEmailSwitchView> {
    const target = resolveTargetCompany(actor, companyId);
    const rows = await this.tx.execute((prisma) =>
      prisma.notificationEmailSetting.findMany({
        where: { companyId: target, enabled: true },
        select: { eventType: true },
      }),
    );
    const on = new Set(rows.map((row) => row.eventType));
    return {
      delivery_available: this.email.isConfigured,
      enabled_event_types: SWITCHABLE.filter((eventType) => on.has(eventType)),
      switchable_event_types: SWITCHABLE,
    };
  }

  async set(
    eventType: string,
    dto: { enabled: boolean; company_id?: string },
    actor: Principal,
  ): Promise<NotificationEmailSwitchView> {
    if (!SWITCHABLE.includes(eventType)) {
      throw new AppError('NOT_FOUND', 'ไม่พบเหตุการณ์แจ้งเตือนที่ระบุ', [
        { field: 'event_type', reason: eventType },
      ]);
    }
    const companyId = resolveTargetCompany(actor, dto.company_id);
    await this.tx.execute(async (prisma) => {
      const key = { companyId_eventType: { companyId, eventType } };
      const before = await prisma.notificationEmailSetting.findUnique({
        where: key,
      });
      await prisma.notificationEmailSetting.upsert({
        where: key,
        create: {
          companyId,
          eventType,
          enabled: dto.enabled,
          updatedBy: actor.userId,
        },
        update: { enabled: dto.enabled, updatedBy: actor.userId },
      });
      await this.audit.record(
        {
          eventType: 'notification.email.switched',
          companyId,
          ...auditActor(actor),
          resourceType: 'notification_email_setting',
          resourceId: eventType,
          before: { enabled: before?.enabled ?? false },
          after: { enabled: dto.enabled },
        },
        { prisma },
      );
    });
    return this.view(actor, companyId);
  }

  /** Every switchable event on, or every one off, in one step. */
  async setAll(
    dto: { enabled: boolean; company_id?: string },
    actor: Principal,
  ): Promise<NotificationEmailSwitchView> {
    const companyId = resolveTargetCompany(actor, dto.company_id);
    await this.tx.execute(async (prisma) => {
      const before = await prisma.notificationEmailSetting.count({
        where: { companyId, enabled: true },
      });
      await prisma.notificationEmailSetting.deleteMany({
        where: { companyId },
      });
      if (dto.enabled) {
        await prisma.notificationEmailSetting.createMany({
          data: SWITCHABLE.map((eventType) => ({
            companyId,
            eventType,
            enabled: true,
            updatedBy: actor.userId,
          })),
        });
      }
      await this.audit.record(
        {
          eventType: 'notification.email.switched_all',
          companyId,
          ...auditActor(actor),
          resourceType: 'notification_email_setting',
          resourceId: companyId,
          before: { enabled_count: before },
          after: { enabled_count: dto.enabled ? SWITCHABLE.length : 0 },
        },
        { prisma },
      );
    });
    return this.view(actor, companyId);
  }
}
