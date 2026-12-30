import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { backgroundTick } from '../common/background-tick';
import { CompanyRepository } from '../crm/product.repositories';
import { FOLLOW_UP_RULE } from '../notifications/coordination-notification-rules';
import { NotificationRulesService } from '../notifications/notification-rules.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CallLogRepository } from './coordination.repositories';

const DEFAULT_INTERVAL_MS = 60_000;
const BATCH = 200;

interface Due {
  id: string;
  companyId: string;
  callLogNo: string;
  subject: string;
  followUpAt: Date;
  ownerUserId: string;
  customer: { nameTh: string } | null;
  unlistedCustomerName: string | null;
}

/**
 * เตือนผู้บันทึกก่อนถึงวันติดตามตามกติกา `calllog.follow_up` รวมใบที่ปิดแล้วแต่ยังตั้งวันไว้. `followUpNotifiedAt`
 * จองก่อนส่ง จึงเตือนครั้งเดียวแม้มีหลาย instance เลื่อนวันแล้วเตือนใหม่.
 */
@Injectable()
export class CallLogFollowUpService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CallLogFollowUpService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly companies: CompanyRepository,
    private readonly rules: NotificationRulesService,
    private readonly callLogs: CallLogRepository,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    const interval =
      this.config.get<number>('coordination.followUpIntervalMs') ??
      DEFAULT_INTERVAL_MS;
    if (interval <= 0) return;
    this.timer = setInterval(
      backgroundTick(this.logger, 'Call log follow-ups', () => this.sweep()),
      interval,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async sweep(now: Date = new Date()): Promise<{ reminded: number }> {
    const companies = (await this.companies.findMany({
      select: { id: true },
    })) as unknown as { id: string }[];
    let reminded = 0;
    for (const { id } of companies) {
      const { enabled, params } = await this.rules.of(id, FOLLOW_UP_RULE);
      if (enabled)
        reminded += await this.company(
          id,
          now,
          (params.before_minutes as number) * 60_000,
        );
    }
    return { reminded };
  }

  private async company(
    companyId: string,
    now: Date,
    beforeMs: number,
  ): Promise<number> {
    const due = (await this.callLogs.findMany({
      where: {
        companyId,
        status: { not: 'cancelled' },
        ownerUserId: { not: null },
        followUpNotifiedAt: null,
        followUpAt: { lte: new Date(now.getTime() + beforeMs) },
      },
      orderBy: { followUpAt: 'asc' },
      take: BATCH,
      select: {
        id: true,
        companyId: true,
        callLogNo: true,
        subject: true,
        followUpAt: true,
        ownerUserId: true,
        customer: { select: { nameTh: true } },
        unlistedCustomerName: true,
      },
    })) as unknown as Due[];

    let reminded = 0;
    for (const row of due) {
      const { count } = await this.callLogs.updateMany({
        where: {
          id: row.id,
          companyId: row.companyId,
          followUpAt: row.followUpAt,
          followUpNotifiedAt: null,
        },
        data: { followUpNotifiedAt: now },
      });
      if (count !== 1) continue;
      await this.notifications.callLogFollowUp(row.ownerUserId, row.companyId, {
        id: row.id,
        callLogNo: row.callLogNo,
        subject: row.subject,
        customer: row.customer?.nameTh ?? row.unlistedCustomerName,
        followUpAt: row.followUpAt,
      });
      reminded += 1;
    }
    return reminded;
  }
}
