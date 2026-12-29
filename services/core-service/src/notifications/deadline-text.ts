const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;
const DAY_MINUTES = 24 * HOUR_MINUTES;

/**
 * `2 วัน 3 ชั่วโมง`, `3 ชั่วโมง 20 นาที`, `20 นาที` — the two largest units, rounded
 * down so nobody is promised time they do not have. Clock time, not working time:
 * the reader compares it with the wall.
 */
export function timeLeft(ms: number): string {
  const minutes = Math.floor(Math.max(ms, 0) / MINUTE_MS);
  if (minutes < 1) return 'ไม่ถึง 1 นาที';

  const days = Math.floor(minutes / DAY_MINUTES);
  const hours = Math.floor((minutes % DAY_MINUTES) / HOUR_MINUTES);
  const parts: [number, string][] = days
    ? [
        [days, 'วัน'],
        [hours, 'ชั่วโมง'],
      ]
    : [
        [hours, 'ชั่วโมง'],
        [minutes % HOUR_MINUTES, 'นาที'],
      ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, unit]) => `${count} ${unit}`)
    .join(' ');
}

const DATE_TIME = new Intl.DateTimeFormat('th-TH-u-ca-buddhist-nu-latn', {
  timeZone: 'Asia/Bangkok',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** `15/01/2570 17:30` — as the screens print a deadline. */
export function bangkokDateTime(at: Date): string {
  return DATE_TIME.format(at);
}
