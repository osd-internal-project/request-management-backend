/** ตัวแปลงค่าจากเซลล์ — ทุกตัวรับข้อความดิบและไม่โยน error; ค่าที่อ่านไม่ได้คืน `INVALID`. */

export const INVALID = Symbol('invalid');
export type Parsed<T> = T | null | typeof INVALID;

export function text(value: string | undefined, max = 2000): string | null {
  const trimmed = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** ข้อความยาวที่ต้องคงบรรทัดไว้ (หมายเหตุ รายละเอียด). */
export function longText(value: string | undefined, max = 8000): string | null {
  const trimmed = (value ?? '').replace(/\r\n/g, '\n').trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** `YYYY-MM-DD[ T]HH:mm[:ss]`, ISO, `DD/MM/YYYY[ HH:mm]` (ค.ศ. หรือ พ.ศ.). เวลาที่ไม่ระบุเขต = เวลาไทย. */
export function dateTime(value: string | undefined): Parsed<Date> {
  const raw = (value ?? '').trim();
  if (!raw) return null;

  let year: number, month: number, day: number;
  let hour = 0,
    minute = 0,
    second = 0;
  let zone: string | null = null;

  const iso = raw.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/,
  );
  const thai = raw.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    hour = Number(iso[4] ?? 0);
    minute = Number(iso[5] ?? 0);
    second = Number(iso[6] ?? 0);
    zone = iso[7] ?? null;
  } else if (thai) {
    [day, month, year] = [Number(thai[1]), Number(thai[2]), Number(thai[3])];
    hour = Number(thai[4] ?? 0);
    minute = Number(thai[5] ?? 0);
    second = Number(thai[6] ?? 0);
  } else {
    return INVALID;
  }
  if (year > 2400) year -= 543;
  if (
    year < 1950 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return INVALID;
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const offset =
    zone === null
      ? '+07:00'
      : zone === 'Z'
        ? 'Z'
        : zone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const parsed = new Date(
    `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${offset}`,
  );
  if (Number.isNaN(parsed.getTime())) return INVALID;
  // 31 ก.พ. → JS เลื่อนเป็นมีนาคม: ถือว่าอ่านไม่ได้
  const check = new Date(parsed.getTime() + 7 * 3600_000);
  if (zone === null && check.getUTCDate() !== day) return INVALID;
  return parsed;
}

/** วันที่อย่างเดียว (คอลัมน์ `@db.Date`) — เที่ยงคืน UTC ของวันนั้น. */
export function dateOnly(value: string | undefined): Parsed<Date> {
  const parsed = dateTime(value);
  if (parsed === null || parsed === INVALID) return parsed;
  const local = new Date(parsed.getTime() + 7 * 3600_000);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()),
  );
}

export function decimal(value: string | undefined): Parsed<number> {
  const raw = (value ?? '').replace(/[,\s฿]/g, '').trim();
  if (!raw) return null;
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return INVALID;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : INVALID;
}

export function integer(value: string | undefined): Parsed<number> {
  const parsed = decimal(value);
  if (parsed === null || parsed === INVALID) return parsed;
  return Number.isInteger(parsed) ? parsed : INVALID;
}

const TRUE = new Set(['1', 'true', 'yes', 'y', 't', 'ใช่', 'x', '✓']);
const FALSE = new Set(['0', 'false', 'no', 'n', 'f', 'ไม่', 'ไม่ใช่']);

export function bool(value: string | undefined): Parsed<boolean> {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (TRUE.has(raw)) return true;
  if (FALSE.has(raw)) return false;
  return INVALID;
}

export function oneOf<T extends string>(
  value: string | undefined,
  values: readonly T[],
): Parsed<T> {
  const raw = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!raw) return null;
  return (values as readonly string[]).includes(raw) ? (raw as T) : INVALID;
}

export function digits(value: string | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/**
 * เก็บผลการแปลงของหนึ่งแถว: ค่าที่อ่านไม่ได้กลายเป็นเหตุผล `field: invalid`,
 * ช่องบังคับที่ว่างกลายเป็น `field: required`.
 */
export class RowReader {
  readonly reasons: string[] = [];
  readonly warnings: string[] = [];

  constructor(
    private readonly row: Readonly<Record<string, string | undefined>>,
  ) {}

  raw(key: string): string | undefined {
    return this.row[key];
  }

  text(key: string, max?: number): string | null {
    return text(this.row[key], max);
  }

  long(key: string, max?: number): string | null {
    return longText(this.row[key], max);
  }

  need(key: string, max?: number): string {
    const value = text(this.row[key], max);
    if (value === null) this.reasons.push(`${key}: required`);
    return value ?? '';
  }

  date(key: string): Date | null {
    return this.take(key, dateOnly(this.row[key]));
  }

  at(key: string): Date | null {
    return this.take(key, dateTime(this.row[key]));
  }

  num(key: string): number | null {
    return this.take(key, decimal(this.row[key]));
  }

  int(key: string): number | null {
    return this.take(key, integer(this.row[key]));
  }

  flag(key: string): boolean | null {
    return this.take(key, bool(this.row[key]));
  }

  pick<T extends string>(key: string, values: readonly T[]): T | null {
    return this.take(key, oneOf(this.row[key], values));
  }

  fail(reason: string): void {
    this.reasons.push(reason);
  }

  warn(warning: string): void {
    this.warnings.push(warning);
  }

  get failed(): boolean {
    return this.reasons.length > 0;
  }

  private take<T>(key: string, parsed: Parsed<T>): T | null {
    if (parsed === INVALID) {
      this.reasons.push(`${key}: invalid`);
      return null;
    }
    return parsed;
  }
}
