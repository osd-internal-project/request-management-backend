import { AppError } from '@request-management/share';
import { bangkokDay } from '../crm/kyc-rules';

/**
 * The day a hold is followed up (user decision 28 ธ.ค. 2569), as the midnight-UTC
 * instant a DATE column stores. Every hold names one: work parked with no date
 * was work nobody came back to. Today counts; a past day would be due already.
 */
export function followUpDate(
  value: string | undefined,
  now = new Date(),
): Date {
  const refuse = (message: string, reason: string): never => {
    throw new AppError('VALIDATION_FAILED', message, [
      { field: 'follow_up_date', reason },
    ]);
  };

  const day = value?.trim();
  if (!day) return refuse('กรุณาระบุวันที่จะติดตาม', 'required');

  const date = new Date(`${day}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    Number.isNaN(date.getTime()) ||
    // `2026-02-31` parses as 3 March.
    date.toISOString().slice(0, 10) !== day
  ) {
    return refuse('วันที่จะติดตามไม่ถูกต้อง', 'invalid');
  }
  if (day < bangkokDay(now)) {
    return refuse('วันที่จะติดตามผ่านไปแล้ว เลือกวันใหม่', 'past');
  }
  return date;
}
