import type { SlaCoverage } from '@prisma/client';
import {
  addWorkingMs,
  DEFAULT_CALENDAR,
  workingMsBetween,
  type WorkingCalendar,
} from '../sla/business-hours';
import type { Coverage } from './coordination-options';
import type { TicketStatus } from './ticket-rules';

/**
 * นาฬิกาของ Ticket — ตารางที่ผู้ใช้อนุมัติอยู่ที่ docs/features/customer-coordination.md.
 * คำนวณใหม่จากประวัติสถานะทุกครั้ง ไม่บวกสะสมทีละขั้น แก้ Job Type หรือวันนัด
 * กลางทางจึงได้ผลเท่ากับตั้งค่านั้นไว้ตั้งแต่ต้น.
 */
export interface ClockPlan {
  readonly startAt: Date;
  readonly budgetHours: number;
  readonly coverage: Coverage;
}

/** Ticket เข้าสถานะนี้เมื่อไร เรียงตามเวลา. */
export interface StatusEntry {
  readonly status: TicketStatus;
  readonly at: Date;
}

export type ClockState = 'running' | 'paused' | 'stopped';

export interface ClockReading {
  readonly dueAt: Date;
  readonly state: ClockState;
  /** ตั้งแต่เมื่อไรที่นาฬิกาไม่เดิน. */
  readonly pausedAt: Date | null;
  readonly accumulatedMs: bigint;
  readonly result: 'met' | 'late' | null;
}

const HOUR_MS = 3_600_000;
/** ใช้เวลาไปเท่านี้แล้วถือว่าใกล้ครบกำหนด. */
const NEAR = 0.75;

const STATE: Record<TicketStatus, ClockState> = {
  new: 'running',
  in_progress: 'running',
  on_hold: 'paused',
  returned: 'paused',
  finished: 'stopped',
  completed: 'stopped',
  cancelled: 'stopped',
};
export const COVERAGE: Record<Coverage, SlaCoverage> = {
  '24': 'H24X7',
  '8': 'H8X5',
};

const latest = (a: Date, b: Date) => (a > b ? a : b);

export function readClock(
  { startAt, budgetHours, coverage }: ClockPlan,
  history: readonly StatusEntry[],
  calendar: WorkingCalendar,
): ClockReading {
  const counted = COVERAGE[coverage];
  let pausedAt: Date | null = null;
  let idleMs = 0;
  for (const { status, at } of history) {
    if (STATE[status] !== 'running') {
      pausedAt ??= at;
    } else if (pausedAt) {
      // พักก่อนถึงวันนัดไม่นับ เพราะนาฬิกายังไม่เริ่ม
      const from = latest(pausedAt, startAt);
      idleMs += workingMsBetween(from, at, calendar, counted);
      pausedAt = null;
    }
  }

  const last = history[history.length - 1]?.status ?? 'new';
  const dueAt = addWorkingMs(
    startAt,
    budgetHours * HOUR_MS + idleMs,
    calendar,
    counted,
  );
  const judged = (last === 'finished' || last === 'completed') && pausedAt;
  return {
    dueAt,
    state: STATE[last],
    pausedAt,
    accumulatedMs: BigInt(idleMs),
    result: judged ? (judged <= dueAt ? 'met' : 'late') : null,
  };
}

export interface StoredClock {
  startAt: Date;
  budgetHours: { toString(): string };
  coverage: string;
  dueAt: Date;
  pausedAt: Date | null;
  accumulatedMs: bigint;
  state: string;
  result: string | null;
}

/**
 * สิ่งที่หน้าจอใช้เขียนป้ายเวลา. เวลาที่เหลือวัดจาก `dueAt` ที่เก็บไว้ ป้าย "เกิน"
 * กับตัวเลขจึงตรงกันเสมอแม้แก้วันหยุดทีหลัง.
 */
export function clockView(
  clock: StoredClock,
  calendar: WorkingCalendar,
  now: Date = new Date(),
) {
  const state = clock.state as ClockState;
  const coverage = clock.coverage as Coverage;
  const hours = Number(clock.budgetHours.toString());
  const at = state === 'running' ? now : (clock.pausedAt ?? now);
  const budgetMs = hours * HOUR_MS;
  const between = (from: Date, to: Date) =>
    workingMsBetween(from, to, calendar, COVERAGE[coverage]);
  const leftMs =
    at > clock.dueAt
      ? 0 - between(clock.dueAt, at)
      : between(latest(at, clock.startAt), clock.dueAt);
  const late = clock.result ? clock.result === 'late' : at > clock.dueAt;
  const waiting = state === 'running' && clock.startAt > now;
  return {
    state,
    hours,
    coverage,
    startAt: clock.startAt,
    dueAt: clock.dueAt,
    /** เวลาทำงานที่เหลือ ติดลบเมื่อเกิน. */
    leftMs,
    /** ยังไม่ถึงวันนัด. */
    waiting,
    near:
      state === 'running' &&
      !waiting &&
      !late &&
      leftMs <= budgetMs * (1 - NEAR),
    late,
    result: clock.result as 'met' | 'late' | null,
  };
}
export type ClockView = ReturnType<typeof clockView>;

export interface StoredCalendar {
  workdayStartMinute: number;
  workdayEndMinute: number;
  breakStartMinute: number | null;
  breakEndMinute: number | null;
  workingWeekdays: number[];
  holidays: unknown;
}

/** บริษัทที่ยังไม่ตั้งปฏิทินใช้ 08:30–17:30 จันทร์ถึงศุกร์ เหมือนนาฬิกาของคำขอ. */
export function workingCalendar(
  stored: StoredCalendar | null,
): WorkingCalendar {
  if (!stored) return DEFAULT_CALENDAR;
  const { holidays, ...window } = stored;
  return {
    ...window,
    holidays: Array.isArray(holidays)
      ? holidays.filter((day): day is string => typeof day === 'string')
      : [],
    timeZone: DEFAULT_CALENDAR.timeZone,
  };
}
