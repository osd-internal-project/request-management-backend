import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TxOption } from '@request-management/share';
import type { WorkingCalendar } from '../sla/business-hours';
import { ServiceCalendarRepository } from '../support/support.repositories';
import type { Coverage } from './coordination-options';
import type { Tx } from './coordination-timeline.service';
import {
  TicketEventRepository,
  TicketSlaClockRepository,
} from './coordination.repositories';
import {
  clockView,
  readClock,
  workingCalendar,
  type ClockPlan,
  type ClockView,
  type StatusEntry,
  type StoredCalendar,
  type StoredClock,
} from './ticket-clock';
import type { Budget } from './ticket-jobs.service';
import type { TicketStatus } from './ticket-rules';

/** เก็บผลของ `readClock` ลงแถวนาฬิกา เพื่อให้รายการเรียงและกรองได้. */
@Injectable()
export class TicketClocksService {
  constructor(
    private readonly clocks: TicketSlaClockRepository,
    private readonly events: TicketEventRepository,
    private readonly calendars: ServiceCalendarRepository,
  ) {}

  async start(
    ticketId: string,
    budget: Budget,
    startAt: Date,
    companyId: string,
    option: Tx,
  ): Promise<void> {
    const plan = planOf(budget, startAt);
    const reading = await this.read(ticketId, plan, companyId, option);
    await this.clocks.create(
      { data: { ticketId, ...plan, ...reading } },
      option,
    );
  }

  /** หลังเปลี่ยนสถานะ. */
  async sync(ticketId: string, companyId: string, option: Tx): Promise<void> {
    const clock = (await this.clocks.findUnique(
      { where: { ticketId } },
      option,
    )) as StoredClock | null;
    if (!clock) return;
    const plan = {
      startAt: clock.startAt,
      budgetHours: Number(clock.budgetHours.toString()),
      coverage: clock.coverage as Coverage,
    };
    await this.clocks.update(
      {
        where: { ticketId },
        data: await this.read(ticketId, plan, companyId, option),
      },
      option,
    );
  }

  /** หลังแก้งานหรือวันนัด. งานที่ไม่ได้ตั้งเวลาไม่มีแถวนาฬิกา. */
  async replan(
    ticketId: string,
    budget: Budget | null,
    startAt: Date,
    companyId: string,
    option: Tx,
  ): Promise<void> {
    if (!budget) {
      if (await this.clocks.count({ where: { ticketId } }, option))
        await this.clocks.delete({ where: { ticketId } }, option);
      return;
    }
    const plan = planOf(budget, startAt);
    const reading = await this.read(ticketId, plan, companyId, option);
    await this.clocks.upsert(
      {
        where: { ticketId },
        create: { ticketId, ...plan, ...reading },
        update: { ...plan, ...reading },
      },
      option,
    );
  }

  preview(
    budget: Budget,
    startAt: Date,
    calendar: WorkingCalendar,
    now: Date,
  ): ClockView {
    const plan = planOf(budget, startAt);
    return clockView(
      { ...plan, ...readClock(plan, [], calendar) },
      calendar,
      now,
    );
  }

  /**
   * ใบที่ใกล้ครบหรือเกินกำหนด ของใบที่ผ่านตัวกรองอื่นแล้ว. "เกิน" เทียบเวลาที่เก็บไว้
   * ส่วน "ใกล้ครบ" คิดในหน่วยเวลาทำการซึ่งฐานข้อมูลคำนวณไม่ได้.
   */
  async idsDue(
    ticket: Prisma.TicketWhereInput,
    due: 'near' | 'late',
    calendar: WorkingCalendar,
  ): Promise<string[]> {
    const now = new Date();
    const where: Prisma.TicketSlaClockWhereInput =
      due === 'late'
        ? {
            OR: [{ state: 'running', dueAt: { lt: now } }, { state: 'paused' }],
          }
        : { state: 'running', startAt: { lte: now }, dueAt: { gte: now } };
    const clocks = (await this.clocks.findMany({
      where: { ...where, ticket },
    })) as unknown as (StoredClock & { ticketId: string })[];
    return clocks
      .filter((clock) =>
        due === 'late'
          ? (clock.pausedAt ?? now) > clock.dueAt
          : clockView(clock, calendar, now).near,
      )
      .map((clock) => clock.ticketId);
  }

  private async read(
    ticketId: string,
    plan: ClockPlan,
    companyId: string,
    option: TxOption,
  ) {
    const [events, calendar] = await Promise.all([
      this.events.findMany(
        {
          where: { ticketId, toStatus: { not: null } },
          orderBy: { seq: 'asc' },
          select: { toStatus: true, createdAt: true },
        },
        option,
      ) as unknown as Promise<{ toStatus: TicketStatus; createdAt: Date }[]>,
      this.calendars.findUnique(
        { where: { companyId } },
        option,
      ) as Promise<StoredCalendar | null>,
    ]);
    const history: StatusEntry[] = events.map((event) => ({
      status: event.toStatus,
      at: event.createdAt,
    }));
    return readClock(plan, history, workingCalendar(calendar));
  }
}

const planOf = (budget: Budget, startAt: Date) => ({
  startAt,
  budgetHours: budget.hours,
  coverage: budget.coverage,
});
