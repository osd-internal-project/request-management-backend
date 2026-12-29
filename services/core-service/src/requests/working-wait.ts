import type { HolidayCalendar } from '@prisma/client';
import {
  addWorkingMs,
  DEFAULT_CALENDAR,
  type WorkingCalendar,
} from '../sla/business-hours';

/**
 * How long a request has been waiting, in the company's working hours and
 * working days (28 ธ.ค. 2569). Always office time (`H8X5`), whatever the type's
 * coverage: these waits are on people, not on a service level.
 */

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** The stored calendar as the arithmetic reads it; none = the standard week, as the SLA clock takes it. */
export function workingCalendarOf(
  stored: HolidayCalendar | null,
): WorkingCalendar {
  if (!stored) return DEFAULT_CALENDAR;
  return {
    workdayStartMinute: stored.workdayStartMinute,
    workdayEndMinute: stored.workdayEndMinute,
    breakStartMinute: stored.breakStartMinute,
    breakEndMinute: stored.breakEndMinute,
    workingWeekdays: stored.workingWeekdays,
    holidays: Array.isArray(stored.holidays)
      ? (stored.holidays as unknown[]).filter(
          (day): day is string => typeof day === 'string',
        )
      : [],
    timeZone: DEFAULT_CALENDAR.timeZone,
  };
}

/** `from`, or the next moment the office is open when it is closed then. */
export function nextOpening(from: Date, calendar: WorkingCalendar): Date {
  // Spending one millisecond lands just inside the next open stretch.
  return new Date(addWorkingMs(from, 1, calendar, 'H8X5').getTime() - 1);
}

export function afterWorkingHours(
  from: Date,
  hours: number,
  calendar: WorkingCalendar,
): Date {
  return nextOpening(
    addWorkingMs(from, hours * HOUR_MS, calendar, 'H8X5'),
    calendar,
  );
}

/** The same time of day `days` working days later; a wait begun after closing begins at the next opening. */
export function afterWorkingDays(
  from: Date,
  days: number,
  calendar: WorkingCalendar,
): Date {
  return nextOpening(
    addWorkingMs(from, days * workingDayMs(calendar), calendar, 'H8X5'),
    calendar,
  );
}

/** When work starts on a calendar day (a DATE column: UTC midnight); a day off gives the next working day. */
export function openingOfDay(day: Date, calendar: WorkingCalendar): Date {
  const midnight = new Date(`${day.toISOString().slice(0, 10)}T00:00:00+07:00`);
  return nextOpening(midnight, calendar);
}

function workingDayMs(calendar: WorkingCalendar): number {
  const { workdayStartMinute: start, workdayEndMinute: end } = calendar;
  const breakStart = calendar.breakStartMinute ?? null;
  const breakEnd = calendar.breakEndMinute ?? null;
  // A break outside the window counts as none, as in `addWorkingMs`.
  const lunch =
    breakStart !== null &&
    breakEnd !== null &&
    breakStart >= start &&
    breakEnd <= end
      ? Math.max(breakEnd - breakStart, 0)
      : 0;
  const minutes = end - start - lunch;
  // No open hours at all: `addWorkingMs` counts elapsed time then, so a day is a day.
  return (minutes > 0 ? minutes : 24 * 60) * MINUTE_MS;
}
