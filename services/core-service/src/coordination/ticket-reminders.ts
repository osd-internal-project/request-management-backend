import type {
  TicketReminderEvent,
  TicketReminderRule,
} from '../notifications/coordination-notification-rules';
import type { EffectiveRule } from '../notifications/notification-rules';
import { workingMsBetween, type WorkingCalendar } from '../sla/business-hours';
import type { Coverage } from './coordination-options';
import { COVERAGE, type ClockView } from './ticket-clock';
import type { TicketStatus } from './ticket-rules';

/**
 * ตอนนี้ต้องเตือนอะไรบ้าง — 9 กติกาที่ผู้ใช้อนุมัติ (docs/features/customer-coordination.md).
 * ตัดสินจากสิ่งที่ส่งไปแล้วในไทม์ไลน์ จึงไม่มีสถานะของตัวเองให้คลาดกับของจริง.
 */
export interface ReminderFacts {
  readonly status: TicketStatus;
  /** เข้าสถานะนี้เมื่อไร. */
  readonly since: Date;
  readonly appointmentAt: Date | null;
  readonly clock: ClockView | null;
  /** เวลาของงานถูกแก้ครั้งล่าสุด นับการเตือนตามเวลาใหม่จากตรงนี้. */
  readonly replannedAt: Date | null;
  readonly sent: readonly { code: TicketReminderRule; at: Date }[];
}

export interface DueReminder {
  readonly code: TicketReminderRule;
  readonly event: TicketReminderEvent;
  /** รอ พัก หรือเกินมานานเท่าไร. */
  readonly waitedMs?: number;
  /** ใช้เวลาไปแล้วร้อยละเท่าไร. */
  readonly percent?: number;
}

export type ReminderRules = ReadonlyMap<string, EffectiveRule>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export function dueReminders(
  facts: ReminderFacts,
  rules: ReminderRules,
  calendar: WorkingCalendar,
  now: Date,
): DueReminder[] {
  const ruleOf = (code: TicketReminderRule) => {
    const rule = rules.get(code);
    return rule?.enabled ? (rule.params as Record<string, number>) : null;
  };
  const worked = (from: Date, coverage: Coverage) =>
    workingMsBetween(from, now, calendar, COVERAGE[coverage]);
  const lastSent = (code: TicketReminderRule, from: Date | null) =>
    facts.sent
      .filter((each) => each.code === code && (!from || each.at >= from))
      .reduce<Date | null>(
        (last, { at }) => (last && last > at ? last : at),
        null,
      );
  /** ยังไม่เคยส่งตั้งแต่ `from` หรือครบรอบส่งซ้ำแล้ว นับเฉพาะเวลาทำการ. */
  const again = (
    code: TicketReminderRule,
    from: Date | null,
    everyMs: number | null,
  ) => {
    const last = lastSent(code, from);
    return !last || (everyMs !== null && worked(last, '8') >= everyMs);
  };

  switch (facts.status) {
    case 'on_hold': {
      const rule = ruleOf('ticket.on_hold');
      const waitedMs = worked(facts.since, '8');
      return rule &&
        waitedMs >= rule.after_hours * HOUR &&
        again('ticket.on_hold', facts.since, rule.repeat_hours * HOUR)
        ? [{ code: 'ticket.on_hold', event: 'on_hold', waitedMs }]
        : [];
    }
    case 'finished': {
      const rule = ruleOf('ticket.uncompleted');
      const day = workingDayMs(calendar);
      return rule &&
        worked(facts.since, '8') >= rule.after_days * day &&
        again('ticket.uncompleted', facts.since, rule.repeat_days * day)
        ? [{ code: 'ticket.uncompleted', event: 'uncompleted' }]
        : [];
    }
    case 'new':
    case 'in_progress':
      return [...unaccepted(), ...timed()];
    default:
      return [];
  }

  function unaccepted(): DueReminder[] {
    const rule = ruleOf('ticket.unaccepted');
    if (facts.status !== 'new' || !rule) return [];
    const { since, appointmentAt, clock } = facts;
    const from = appointmentAt && appointmentAt > since ? appointmentAt : since;
    const waitedMs = worked(from, clock?.coverage ?? '8');
    return waitedMs >= rule.after_minutes * MINUTE &&
      again('ticket.unaccepted', from, null)
      ? [{ code: 'ticket.unaccepted', event: 'unaccepted', waitedMs }]
      : [];
  }

  /**
   * สองสาย: ถึงผู้รับ และถึงหัวหน้า. แต่ละสายส่งเฉพาะขั้นไกลสุดที่ถึงแล้ว
   * แก้งานจนเวลาเหลือน้อยหรือระบบหยุดไปจึงไม่ได้ข้อความรวดเดียวหลายขั้น.
   */
  function timed(): DueReminder[] {
    const { clock, replannedAt } = facts;
    if (!clock || clock.state !== 'running' || clock.waiting) return [];
    const budgetMs = clock.hours * HOUR;
    const usedMs = budgetMs - clock.leftMs;
    const overMs = -clock.leftMs;
    const percent = Math.floor((usedMs / budgetMs) * 100);

    const part = (code: TicketReminderRule): Step[] => {
      const rule = ruleOf(code);
      return rule
        ? [
            {
              atMs: (budgetMs * rule.percent) / 100,
              everyMs: null,
              reminder: { code, event: 'time_used', percent },
            },
          ]
        : [];
    };
    const over = (code: TicketReminderRule): Step[] => {
      const rule = ruleOf(code);
      return rule
        ? [
            {
              atMs: budgetMs + rule.after_minutes * MINUTE,
              everyMs: rule.repeat_minutes * MINUTE,
              reminder: { code, event: 'overdue', waitedMs: overMs },
            },
          ]
        : [];
    };
    const full: Step[] = ruleOf('ticket.due')
      ? [
          {
            atMs: budgetMs,
            everyMs: null,
            reminder: { code: 'ticket.due', event: 'due' },
          },
        ]
      : [];

    return [
      [
        ...part('ticket.time_first'),
        ...part('ticket.time_third'),
        ...over('ticket.overdue'),
      ],
      [...part('ticket.time_second'), ...full, ...over('ticket.overdue_head')],
    ].flatMap((line) => {
      const step = line
        .filter(({ atMs }) => usedMs >= atMs)
        .sort((a, b) => b.atMs - a.atMs)[0];
      return step && again(step.reminder.code, replannedAt, step.everyMs)
        ? [step.reminder]
        : [];
    });
  }
}

interface Step {
  /** ใช้เวลาไปเท่านี้แล้วจึงเตือน. */
  readonly atMs: number;
  /** `null` = ครั้งเดียว. */
  readonly everyMs: number | null;
  readonly reminder: DueReminder;
}

/** หนึ่งวันทำการของบริษัท ไม่รวมพักเที่ยง. */
function workingDayMs(calendar: WorkingCalendar): number {
  const { workdayStartMinute: open, workdayEndMinute: close } = calendar;
  const [from, to] = [calendar.breakStartMinute, calendar.breakEndMinute];
  const rest =
    from != null && to != null && from < to && from >= open && to <= close
      ? to - from
      : 0;
  return (close - open - rest) * MINUTE;
}

/** `1 ชม. 20 นาที` */
export function durationText(ms: number): string {
  const total = Math.max(Math.floor(ms / MINUTE), 1);
  const [hours, minutes] = [Math.floor(total / 60), total % 60];
  return [hours && `${hours} ชม.`, minutes && `${minutes} นาที`]
    .filter(Boolean)
    .join(' ');
}
