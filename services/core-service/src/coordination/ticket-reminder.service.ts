import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaTransactionService } from '@request-management/share';
import { backgroundTick } from '../common/background-tick';
import { CompanyRepository } from '../crm/product.repositories';
import {
  TICKET_REMINDER_RULES,
  type TicketReminderRule,
} from '../notifications/coordination-notification-rules';
import { NotificationRulesService } from '../notifications/notification-rules.service';
import type { WorkingCalendar } from '../sla/business-hours';
import type { Change } from './changes';
import { CoordinationTimeline } from './coordination-timeline.service';
import {
  TicketEventRepository,
  TicketRepository,
} from './coordination.repositories';
import { clockView } from './ticket-clock';
import { TicketNoticesService } from './ticket-notices.service';
import { TicketReader } from './ticket-reader.service';
import {
  dueReminders,
  type DueReminder,
  type ReminderFacts,
} from './ticket-reminders';
import type { TicketStatus } from './ticket-rules';

const DEFAULT_INTERVAL_MS = 60_000;
const BATCH = 200;
/** ชื่อบนไทม์ไลน์ ที่เหลือบอกเป็นจำนวน. */
const NAMES_SHOWN = 5;
/** ไม่มีใครให้ส่ง (ยังไม่ตั้งหัวหน้าหรือสิทธิ์) ลองหาใหม่ทุกเท่านี้ ไม่ใช่ทุกนาที. */
const NOBODY_RETRY_MS = 15 * 60_000;

const WATCHED = {
  id: true,
  companyId: true,
  status: true,
  assigneeUserId: true,
  createdAt: true,
  appointmentAt: true,
  slaClock: true,
  events: {
    where: {
      OR: [
        { toStatus: { not: null } },
        { type: { in: ['reminded', 'updated'] } },
      ],
    },
    orderBy: { seq: 'asc' },
    select: { type: true, toStatus: true, data: true, createdAt: true },
  },
} satisfies Prisma.TicketSelect;
type Watched = Prisma.TicketGetPayload<{ select: typeof WATCHED }>;

/** สิ่งที่บันทึกลงไทม์ไลน์ และใช้ดูว่าเตือนไปแล้วเมื่อไร. */
interface RemindedData {
  code: TicketReminderRule;
}

/**
 * เตือนตามเวลาของ Ticket ทุกนาที. จองด้วยบรรทัดบนไทม์ไลน์ก่อนส่ง หลาย instance
 * จึงส่งครั้งเดียว และผู้ใช้เห็นว่าระบบเตือนใครไปเมื่อไร.
 */
@Injectable()
export class TicketReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TicketReminderService.name);
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;
  /** `ใบ กติกา` ที่ไม่มีใครให้ส่ง → ลองใหม่ได้เมื่อไร. */
  private readonly nobody = new Map<string, number>();

  constructor(
    private readonly companies: CompanyRepository,
    private readonly tickets: TicketRepository,
    private readonly events: TicketEventRepository,
    private readonly reader: TicketReader,
    private readonly notices: TicketNoticesService,
    private readonly rules: NotificationRulesService,
    private readonly timeline: CoordinationTimeline,
    private readonly transactions: PrismaTransactionService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    const interval =
      this.config.get<number>('coordination.ticketReminderIntervalMs') ??
      DEFAULT_INTERVAL_MS;
    if (interval <= 0) return;
    this.timer = setInterval(
      backgroundTick(this.logger, 'Ticket reminders', () => this.tick()),
      interval,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** รอบก่อนยังไม่จบก็ข้ามรอบนี้. */
  private async tick(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      await this.sweep();
    } finally {
      this.sweeping = false;
    }
  }

  async sweep(now: Date = new Date()): Promise<{ reminded: number }> {
    const companies = (await this.companies.findMany({
      select: { id: true },
    })) as unknown as { id: string }[];
    for (const [key, until] of this.nobody)
      if (until <= now.getTime()) this.nobody.delete(key);
    let reminded = 0;
    for (const { id } of companies) reminded += await this.company(id, now);
    return { reminded };
  }

  private async company(companyId: string, now: Date): Promise<number> {
    const [rules, calendar] = await Promise.all([
      this.rules.allOf(companyId, TICKET_REMINDER_RULES),
      this.reader.calendar(companyId),
    ]);
    let reminded = 0;
    let after: string | undefined;
    for (;;) {
      const rows = (await this.tickets.findMany({
        where: {
          companyId,
          ...(after ? { id: { gt: after } } : {}),
          OR: [
            { status: { in: ['new', 'on_hold', 'finished'] } },
            { status: 'in_progress', slaClock: { isNot: null } },
          ],
        },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: WATCHED,
      })) as unknown as Watched[];

      for (const row of rows) {
        const due = dueReminders(
          factsOf(row, calendar, now),
          rules,
          calendar,
          now,
        );
        for (const reminder of due)
          if (await this.send(row, reminder, now)) reminded += 1;
      }
      if (rows.length < BATCH) return reminded;
      after = rows[rows.length - 1].id;
    }
  }

  /** ใบหนึ่งมีปัญหาไม่ทำให้ใบอื่นไม่ได้เตือน รอบถัดไปลองใหม่. */
  private async send(
    row: Watched,
    reminder: DueReminder,
    now: Date,
  ): Promise<boolean> {
    const { id, companyId } = row;
    const key = `${id} ${reminder.code}`;
    if (this.nobody.has(key)) return false;
    try {
      const people = await this.notices.reminderRecipients(
        id,
        companyId,
        reminder.code,
      );
      if (!people.length) {
        this.nobody.set(key, now.getTime() + NOBODY_RETRY_MS);
        return false;
      }
      if (!(await this.claim(row, reminder, people, now))) return false;
      await this.notices.remind(id, companyId, reminder, people);
      return true;
    } catch (error) {
      this.logger.error(
        `Ticket ${id} ${reminder.code} reminder failed`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  /** ล็อกแถวก่อนเหมือนทุกการเปลี่ยน ใบที่เปลี่ยนไปหรือเตือนไปแล้วข้าม. */
  private claim(
    row: Watched,
    { code, percent, waitedMs }: DueReminder,
    people: readonly { displayName: string }[],
    now: Date,
  ): Promise<boolean> {
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const { count } = await this.tickets.updateMany(
        {
          where: {
            id: row.id,
            companyId: row.companyId,
            status: row.status,
            assigneeUserId: row.assigneeUserId,
          },
          data: { status: row.status },
        },
        option,
      );
      if (count !== 1) return false;
      // อ่านหลังได้ล็อก จึงเห็นบรรทัดที่อีก instance เพิ่งเขียน
      const already = await this.events.count(
        {
          where: {
            ticketId: row.id,
            type: 'reminded',
            data: { path: ['code'], equals: code },
            createdAt: { gt: lastReminded(row, code) },
          },
        },
        option,
      );
      if (already) return false;
      await this.timeline.reminded(
        row.id,
        {
          code,
          ...(percent === undefined ? {} : { percent }),
          ...(waitedMs === undefined
            ? {}
            : { minutes: Math.floor(waitedMs / 60_000) }),
          names: people
            .slice(0, NAMES_SHOWN)
            .map(({ displayName }) => displayName),
          more: Math.max(people.length - NAMES_SHOWN, 0),
        },
        now,
        option,
      );
      return true;
    });
  }
}

const codeOf = (data: Prisma.JsonValue) =>
  (data as unknown as RemindedData).code;

function lastReminded(row: Watched, code: TicketReminderRule): Date {
  return (
    row.events
      .filter(({ type, data }) => type === 'reminded' && codeOf(data) === code)
      .at(-1)?.createdAt ?? new Date(0)
  );
}

function factsOf(
  row: Watched,
  calendar: WorkingCalendar,
  now: Date,
): ReminderFacts {
  const at = (keep: (event: Watched['events'][number]) => boolean) =>
    row.events.filter(keep).at(-1)?.createdAt ?? null;
  return {
    status: row.status as TicketStatus,
    since: at(({ toStatus }) => toStatus !== null) ?? row.createdAt,
    appointmentAt: row.appointmentAt,
    // งานพักและงานที่เสร็จเตือนจาก `since` ไม่ใช้นาฬิกา
    clock:
      row.slaClock?.state === 'running'
        ? clockView(row.slaClock, calendar, now)
        : null,
    // `due_at` เปลี่ยนจากการแก้เมื่อแก้งานหรือวันนัดเท่านั้น
    replannedAt: at(
      ({ type, data }) =>
        type === 'updated' &&
        ((data as { changes?: Change[] } | null)?.changes ?? []).some(
          ({ field }) => field === 'due_at',
        ),
    ),
    sent: row.events
      .filter(({ type }) => type === 'reminded')
      .map(({ data, createdAt }) => ({ code: codeOf(data), at: createdAt })),
  };
}
