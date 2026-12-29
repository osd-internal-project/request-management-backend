import { HttpStatus } from '@nestjs/common';
import type { RequestStatus, SlaCoverage } from '@prisma/client';
import { AppError } from '@request-management/share';
import { DEFAULT_CALENDAR, localDay } from '../sla/business-hours';
import { boundKeys } from './form-binding';
import type { FieldChange } from './request-edits';

/**
 * วันที่ต้องการ (user decision 28 ธ.ค. 2569): one column, `Request.neededByDate`,
 * for the date forms kept as an answer under one of these two names.
 *
 * Both names are still accepted in `form_data`, first one first, because
 * integrations and the stored forms use them. They are never written there any
 * more; a request from before keeps them until its date is changed.
 */
export const NEEDED_BY_KEYS = ['needed_by_date', 'needed_by'] as const;

/** What the API calls the field, in bodies and in error details. */
export const NEEDED_BY_FIELD = 'needed_by_date';
export const NEEDED_BY_TITLE = 'วันที่ต้องการ';

/** After submit only a request sent back to its requester takes another date. */
const NEEDED_BY_EDITABLE: readonly RequestStatus[] = ['draft', 'returned'];

type Answers = Record<string, unknown>;

/** The parts of a request that say when it is wanted. */
export interface NeededBySource {
  readonly neededByDate?: Date | null;
  readonly formData: unknown;
}

const asAnswers = (value: unknown): Answers =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Answers)
    : {};

const isBlank = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '');

function withoutNeededBy(answers: Answers): Answers {
  const rest = { ...answers };
  for (const key of NEEDED_BY_KEYS) delete rest[key];
  return rest;
}

/**
 * `YYYY-MM-DD` as the midnight-UTC instant Prisma stores in a DATE column, or
 * null for anything else, a day that does not exist (`2026-02-31`) included.
 */
export function calendarDate(value: unknown): Date | null {
  // Year 0000 parses here but PostgreSQL has none.
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && neededByText(date) === value
    ? date
    : null;
}

/** The day as `YYYY-MM-DD`: a DATE comes back as midnight UTC, so no zone applies. */
export function neededByText(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

function parsed(value: unknown): Date {
  const date = calendarDate(value);
  if (date) return date;
  throw new AppError('VALIDATION_FAILED', 'วันที่ต้องการไม่ถูกต้อง', [
    { field: NEEDED_BY_FIELD, reason: 'ต้องเป็นวันที่รูปแบบ ปปปป-ดด-วว' },
  ]);
}

/**
 * Takes the date out of a create or edit body. `undefined` = the body does not
 * speak of it, null = it says there is none.
 *
 * `held` is the form as stored: an old name sent back exactly as it stands
 * there says nothing new, whether or not it is a real date.
 */
export function takeNeededBy(
  given: string | null | undefined,
  form: Answers = {},
  held: Answers = {},
): { neededByDate: Date | null | undefined; answers: Answers } {
  const answers = withoutNeededBy(form);
  if (given !== undefined) {
    return { neededByDate: given === null ? null : parsed(given), answers };
  }

  const key = NEEDED_BY_KEYS.find((name) => !isBlank(form[name]));
  if (!key) {
    const sent = NEEDED_BY_KEYS.some((name) => form[name] !== undefined);
    return { neededByDate: sent ? null : undefined, answers };
  }
  return {
    neededByDate: form[key] === held[key] ? undefined : parsed(form[key]),
    answers,
  };
}

/** When the request is wanted: its column, or the answer of one from before it. */
export function neededByOf(request: NeededBySource): Date | null {
  if (request.neededByDate) return request.neededByDate;
  const form = asAnswers(request.formData);
  return calendarDate(form.needed_by_date) ?? calendarDate(form.needed_by);
}

/**
 * The form's answers with the date back under its old names, for what reads
 * answers by the form's own keys: approval and flow conditions, a LINE card.
 */
export function answersWithNeededBy(request: NeededBySource): Answers {
  const form = asAnswers(request.formData);
  const date = neededByText(request.neededByDate);
  return date ? { ...form, needed_by_date: date, needed_by: date } : form;
}

/**
 * What an edit does to the date, and the whole form to save — `undefined` when
 * the edit leaves the form alone.
 *
 * The stored form keeps its old names untouched unless the date changes; then
 * they leave it, or they would bring the old date back.
 */
export function neededByEdit(
  request: NeededBySource & { readonly status: RequestStatus },
  given: string | null | undefined,
  form: Answers | undefined,
): {
  form: Answers | undefined;
  change: { neededByDate: Date | null; field: FieldChange } | null;
} {
  const held = asAnswers(request.formData);
  const { neededByDate, answers } = takeNeededBy(given, form, held);
  const before = neededByText(neededByOf(request));
  if (neededByDate === undefined || neededByText(neededByDate) === before) {
    return { form: form && { ...held, ...answers }, change: null };
  }

  if (!NEEDED_BY_EDITABLE.includes(request.status)) {
    throw new AppError(
      'VALIDATION_FAILED',
      'แก้วันที่ต้องการได้เฉพาะตอนคำขอถูกส่งกลับ',
      [{ field: NEEDED_BY_FIELD, reason: 'locked_after_submit' }],
    );
  }
  const hasOldName = NEEDED_BY_KEYS.some((key) => key in held);
  return {
    form:
      form || hasOldName ? { ...withoutNeededBy(held), ...answers } : undefined,
    change: {
      neededByDate,
      field: {
        field: NEEDED_BY_FIELD,
        title: NEEDED_BY_TITLE,
        before,
        after: neededByText(neededByDate),
      },
    },
  };
}

/** Whether a changed field is the date under an old name; `neededByEdit` reports it. */
export function isNeededByKey(field: string): boolean {
  return (NEEDED_BY_KEYS as readonly string[]).includes(field);
}

/**
 * Whether the form insists on the date: it feeds an advance's "needed by" and
 * is marked required. Read from the form, never from the type's code — every
 * other form's `required` no longer holds a submit back (28 ธ.ค. 2569).
 */
export function requiresNeededBy(schema: unknown): boolean {
  const key = boundKeys(schema, 'disbursement').get('needed_by');
  const required = asAnswers(schema).required;
  return Boolean(key) && Array.isArray(required) && required.includes(key);
}

/** The form less the two old names, for checks that read answers by key. */
export function schemaWithoutNeededBy(schema: unknown): unknown {
  const form = asAnswers(schema);
  return {
    ...form,
    properties: withoutNeededBy(asAnswers(form.properties)),
    required: Array.isArray(form.required)
      ? form.required.filter((name) => !isNeededByKey(String(name)))
      : undefined,
  };
}

/**
 * Whether the day is over: at the end of the company's workday, or at midnight
 * for a type covered around the clock.
 */
export function isPastDay(
  date: Date,
  at: Date,
  coverage: SlaCoverage,
  workdayEndMinute: number,
): boolean {
  const today = localDay(at, DEFAULT_CALENDAR);
  const day = neededByText(date)!;
  if (today.date !== day) return today.date > day;
  return coverage !== 'H24X7' && today.minuteOfDay >= workdayEndMinute;
}

export function pastNeededBy(): AppError {
  return new AppError(
    'VALIDATION_FAILED',
    'วันที่ต้องการผ่านไปแล้ว เลือกวันใหม่',
    [{ field: NEEDED_BY_FIELD, reason: 'past' }],
    HttpStatus.UNPROCESSABLE_ENTITY,
  );
}

/**
 * Whether the date differs from the one last submitted, by the edit history
 * since (oldest first). Edits from before the column carry the form's old names.
 */
export function neededByChangedIn(
  edits: readonly unknown[],
  current: Date | null,
): boolean {
  const changes = edits
    .flatMap((data) => {
      const fields = asAnswers(data).fields;
      return Array.isArray(fields) ? (fields as unknown[]).map(asAnswers) : [];
    })
    .filter((change) => isNeededByKey(String(change.field)));
  if (!changes.length) return false;
  return (changes[0].before ?? null) !== neededByText(current);
}
