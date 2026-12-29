import { AppError, ErrorDetail } from '@request-management/share';
import { computedFieldProblems } from './computed-fields';
import {
  calendarDate,
  NEEDED_BY_FIELD,
  NEEDED_BY_TITLE,
  requiresNeededBy,
  schemaWithoutNeededBy,
} from './needed-by-date';

/** The slice of a `RequestType.formSchema` this checks. */
export interface FormSchema {
  required?: string[];
  properties?: Record<string, FormSchemaProperty>;
}

/**
 * One field of a form.
 *
 * `type: 'array'` is a table: `items` carries the columns as a schema of its
 * own and `maxItems` caps how many rows the person filling it in may add.
 * Plain JSON Schema vocabulary, like every other key here — the system's own
 * concerns are the ones spelled `x-`.
 */
export interface FormSchemaProperty {
  title?: string;
  type?: string;
  items?: FormSchema;
  maxItems?: number;
  /*
    The constraints below were declared in every stored schema and read by
    nobody until 9 ก.ย. 2569. A form could say `enum: ['ปกติ','เร่งด่วน']` and
    accept "ด่วนสุด ๆ" without a murmur — see `invalidFields`.
  */
  enum?: unknown[];
  format?: string;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  /** Boolean only: what to call `true` / `false` on screen. Defaults ใช่ / ไม่ใช่. */
  'x-true-label'?: string;
  'x-false-label'?: string;
  /** CD-80 — worked out by the system; see `computed-fields.ts`. */
  'x-computed'?: unknown;
  /** How much of a form row the field takes; absent = the screen decides. */
  'x-width'?: unknown;
}

/** `x-width` values the form grid knows; anything else would render as the default width. */
export const FORM_FIELD_WIDTHS = ['third', 'half', 'full'] as const;
export type FormFieldWidth = (typeof FORM_FIELD_WIDTHS)[number];

export function isFormFieldWidth(value: unknown): value is FormFieldWidth {
  return (FORM_FIELD_WIDTHS as readonly unknown[]).includes(value);
}

/** `format` values the renderers know; anything else would save and render as plain text. */
export const FORM_FIELD_FORMATS = ['date', 'date-time'] as const;

/** One entry of `RequestType.requiredDocs`. */
export interface RequiredDoc {
  code: string;
  name: string;
  /** Absent in rows saved before the flag existed; those stay required. */
  required: boolean;
}

/**
 * REQ-03 — what stops a submit, and says which field is missing.
 *
 * "ยื่นไม่ได้" on its own sends the user hunting; §16 หน้าที่ 3 shows the form
 * naming what is absent. So every failure carries the field and its human
 * label, and **all** problems are reported together — fixing one thing only to
 * be told about the next is the slowest possible way to fill in a form.
 */
export function assertSubmittable(input: {
  formSchema: unknown;
  requiredDocs: unknown;
  formData: Record<string, unknown>;
  attachmentCodes: readonly string[];
  /** The type's `refRequired`, and the reference the requester gave. */
  refRequired?: boolean;
  refId?: string | null;
  /**
   * วันที่ต้องการ, for the request's own form only: the two old names are then
   * not looked for in `formData`. Left out for a later step's form.
   */
  neededByDate?: Date | null;
}): void {
  const ownForm = input.neededByDate !== undefined;
  const formSchema = ownForm
    ? schemaWithoutNeededBy(input.formSchema)
    : input.formSchema;
  const details: ErrorDetail[] = [
    ...missingFields(formSchema, input.formData),
    ...(ownForm && !input.neededByDate && requiresNeededBy(input.formSchema)
      ? [{ field: NEEDED_BY_FIELD, reason: NEEDED_BY_TITLE }]
      : []),
    ...invalidFields(formSchema, input.formData),
    /*
      `อ้างอิงดีล` is not part of `formSchema` — it is a column on the request —
      so no schema rule reaches it and the check has to be here. It lived only
      in the submit screen until 1 ก.ย. 2569, which made it a rule anybody
      calling the API could skip (ROLE-01: the screen is convenience, never
      control).
    */
    ...(input.refRequired && isBlank(input.refId)
      ? [{ field: 'ref_id', reason: 'อ้างอิงดีล' }]
      : []),
    ...missingDocs(input.requiredDocs, input.attachmentCodes),
  ];

  if (!details.length) return;

  const hasDoc = details.some((detail) => detail.field === 'attachments');

  throw new AppError(
    hasDoc ? 'REQ_DOC_MISSING' : 'REQ_FIELD_MISSING',
    hasDoc ? 'เอกสารบังคับยังไม่ครบ' : 'กรอกข้อมูลบังคับไม่ครบ',
    details,
  );
}

/**
 * The receiver's form, checked the same way the requester's is at submit.
 *
 * Separate from `assertSubmittable` because it is a different moment and a
 * different form: no documents are involved, and a type with no second form
 * asks for nothing rather than passing an empty check.
 */
export function assertReceiverFormComplete(
  schema: unknown,
  formData: Record<string, unknown>,
): void {
  if (!schema) return;

  const details = [
    ...missingFields(schema, formData),
    ...invalidFields(schema, formData),
  ];
  if (!details.length) return;

  throw new AppError('REQ_FIELD_MISSING', 'กรอกฟอร์มผู้รับคำขอไม่ครบ', details);
}

/**
 * Who receives a request of this type: the type's fixed receiver when it has
 * one, otherwise the requester's choice. Naming anyone else is refused, not overwritten.
 */
export function receiverFor(
  type: { receiverUserId: string | null },
  chosen: string | null | undefined,
): string | null {
  const fixed = type.receiverUserId;
  if (!fixed) return chosen ?? null;

  if (chosen && chosen !== fixed) {
    throw new AppError(
      'VALIDATION_FAILED',
      'ประเภทคำขอนี้กำหนดผู้รับเรื่องไว้แล้ว เปลี่ยนไม่ได้',
      [{ field: 'receiver_user_id', reason: 'fixed_by_type' }],
    );
  }

  return fixed;
}

/**
 * The units a request can wait in as a team's queue (D8, 17 ธ.ค. 2569).
 *
 * A ฝ่าย or the company as a queue would put a request in front of everybody
 * in it, and "everybody" answers for nothing — a request sent that high must
 * name its receiver. A ตำแหน่ง is a seat, not a team.
 */
export const QUEUE_UNIT_KINDS: readonly string[] = ['DEPARTMENT', 'TEAM'];

/**
 * The receiving team's member holding the least open work; a tie goes to the
 * lowest id so the same data always picks the same person. No member = null.
 */
export function pickReceiver(
  candidates: readonly { userId: string; open: number }[],
): { userId: string; open: number } | null {
  return (
    [...candidates].sort(
      (a, b) => a.open - b.open || a.userId.localeCompare(b.userId),
    )[0] ?? null
  );
}

function missingFields(
  schema: unknown,
  formData: Record<string, unknown>,
): ErrorDetail[] {
  const parsed = asSchema(schema);
  if (!parsed) return [];

  const missing = (parsed.required ?? [])
    .filter((field) => isBlank(formData[field]))
    .map((field) => ({
      field,
      // The label from the schema, so the message names what the user sees on
      // screen rather than the storage key.
      reason: parsed.properties?.[field]?.title ?? field,
    }));

  return [...missing, ...tableProblems(parsed, formData)];
}

/**
 * What is wrong inside the tables — row by row, column by column.
 *
 * Reported as `lines[2].qty` rather than as one failure on `lines`, for the
 * same reason `assertSubmittable` reports every field at once: a table can be
 * long, and "lines ไม่ครบ" leaves the person filling it in to hunt for the row.
 *
 * A table that is not required and was left empty is not a problem — the empty
 * case is already covered by `required` above.
 */
function tableProblems(
  parsed: FormSchema,
  formData: Record<string, unknown>,
): ErrorDetail[] {
  const details: ErrorDetail[] = [];

  for (const [name, property] of Object.entries(parsed.properties ?? {})) {
    const columns = tableOf(property);
    if (!columns) continue;

    const rows = rowsOf(formData[name]);
    if (!rows) continue;

    if (property.maxItems !== undefined && rows.length > property.maxItems) {
      details.push({
        field: name,
        reason: `เกิน ${property.maxItems} แถว`,
      });
    }

    rows.forEach((row, index) => {
      for (const column of columns.required ?? []) {
        if (!isBlank(row[column])) continue;

        details.push({
          field: `${name}[${index}].${column}`,
          reason: columns.properties?.[column]?.title ?? column,
        });
      }
    });
  }

  return details;
}

/**
 * What is *wrong* with the answers that are there — REQ-03's other half.
 *
 * Until 9 ก.ย. 2569 a submit checked only that required fields were non-empty.
 * Every other rule the schema declared — `enum`, `type`, `format`, `maxLength`,
 * `minimum`/`maximum` — was decoration: a value outside the list was written to
 * the database in silence, and the first sign of it was a report that would not
 * add up. Two rows in the OSD import prove it, `priority: "ปกติ"` against an
 * enum of four English codes, and `deal_value: "800000"` as a string in a
 * number field.
 *
 * Deliberately separate from {@link missingFields}: that one asks whether an
 * answer is *there*, this one asks whether it is *allowed*. A blank optional
 * field is not wrong, so everything empty is skipped here and left to the
 * required check.
 */
function invalidFields(
  schema: unknown,
  formData: Record<string, unknown>,
  prefix = '',
): ErrorDetail[] {
  const parsed = asSchema(schema);
  if (!parsed) return [];

  const details: ErrorDetail[] = [];

  for (const [name, property] of Object.entries(parsed.properties ?? {})) {
    const value = formData?.[name];

    // Absent is `missingFields`' business, whether or not it is required.
    if (isBlank(value)) continue;

    const field = `${prefix}${name}`;
    const columns = tableOf(property);

    if (columns) {
      const rows = rowsOf(value) ?? [];

      rows.forEach((row, index) => {
        details.push(...invalidFields(columns, row, `${field}[${index}].`));
      });

      continue;
    }

    const problem = problemWith(property, value);

    if (problem) details.push({ field, reason: problem });
  }

  return details;
}

/** The one rule this value breaks, in the words the person will read. */
function problemWith(
  property: FormSchemaProperty,
  value: unknown,
): string | null {
  const label = property.title ?? '';
  const named = label ? `${label}: ` : '';

  /*
    `enum` first, and before the type check. A choice stored as
    `{ type: 'string', enum: [...] }` that is given a number should be told it
    is not one of the choices — which is what the person has to fix — rather
    than that it is not a string, which is true but useless.
  */
  if (Array.isArray(property.enum) && property.enum.length) {
    return property.enum.includes(value)
      ? null
      : `${named}ต้องเป็นหนึ่งใน ${property.enum.map(String).join(' / ')}`;
  }

  if (property.type === 'number' || property.type === 'integer') {
    if (typeof value !== 'number' || Number.isNaN(value)) {
      return `${named}ต้องเป็นตัวเลข`;
    }
    if (property.type === 'integer' && !Number.isInteger(value)) {
      return `${named}ต้องเป็นจำนวนเต็ม`;
    }
    if (property.minimum !== undefined && value < property.minimum) {
      return `${named}ต้องไม่น้อยกว่า ${property.minimum}`;
    }
    if (property.maximum !== undefined && value > property.maximum) {
      return `${named}ต้องไม่เกิน ${property.maximum}`;
    }

    return null;
  }

  if (property.type === 'boolean' && typeof value !== 'boolean') {
    return `${named}ต้องเป็น true หรือ false`;
  }

  if (property.type === 'string' || property.format || property.maxLength) {
    if (typeof value !== 'string') return `${named}ต้องเป็นข้อความ`;

    if (property.format === 'date' && !calendarDate(value)) {
      return `${named}ต้องเป็นวันที่รูปแบบ ปปปป-ดด-วว`;
    }
    if (property.format === 'date-time' && !isDateTime(value)) {
      return `${named}ต้องเป็นวันที่และเวลา (ISO 8601 พร้อมเขตเวลา)`;
    }
    if (property.maxLength !== undefined && value.length > property.maxLength) {
      return `${named}ยาวเกิน ${property.maxLength} ตัวอักษร`;
    }
  }

  return null;
}

/** ISO 8601 with an explicit offset, on a real calendar date — what the web picker sends. */
function isDateTime(value: string): boolean {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(
      value,
    )
  ) {
    return false;
  }

  return (
    calendarDate(value.slice(0, 10)) !== null &&
    !Number.isNaN(Date.parse(value))
  );
}

function missingDocs(
  requiredDocs: unknown,
  attached: readonly string[],
): ErrorDetail[] {
  if (!Array.isArray(requiredDocs)) return [];

  const present = new Set(attached);

  return (requiredDocs as unknown[])
    .map(asDoc)
    .filter(
      (doc): doc is RequiredDoc =>
        doc !== null && doc.required && !present.has(doc.code),
    )
    .map((doc) => ({ field: 'attachments', reason: doc.name }));
}

/** Empty string and whitespace count as missing; `0` and `false` do not. */
function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function asSchema(value: unknown): FormSchema | null {
  if (typeof value !== 'object' || value === null) return null;

  const record = value as Record<string, unknown>;
  const required = Array.isArray(record.required)
    ? (record.required as unknown[]).filter(
        (item): item is string => typeof item === 'string',
      )
    : undefined;

  const properties =
    typeof record.properties === 'object' && record.properties !== null
      ? (record.properties as FormSchema['properties'])
      : undefined;

  return { required, properties };
}

/** A table's column schema, or null when the field is not one. */
function tableOf(property: FormSchemaProperty | undefined): FormSchema | null {
  if (property?.type !== 'array') return null;

  return asSchema(property.items);
}

/** The rows a person filled in, or null when the value is not a table. */
function rowsOf(value: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(value)) return null;

  return value.filter(
    (row): row is Record<string, unknown> =>
      typeof row === 'object' && row !== null && !Array.isArray(row),
  );
}

function asDoc(value: unknown): RequiredDoc | null {
  if (typeof value !== 'object' || value === null) return null;

  const record = value as Record<string, unknown>;
  if (typeof record.code !== 'string') return null;

  // `name` is what the user is told is missing, so only a real string will do —
  // coercing whatever is there risks telling them to attach "[object Object]".
  return {
    code: record.code,
    name: typeof record.name === 'string' ? record.name : record.code,
    required: record.required !== false,
  };
}

/**
 * REQ-04: the return reason must come from the type's own list.
 *
 * Accepting an arbitrary code would defeat the purpose — the list exists so
 * bounce causes can be counted, and a free-form code is a category of one.
 *
 * A type that declares no list (17 ธ.ค. 2569) may still be returned: the code
 * is then not asked for, and the remark carries the reason instead. Until then
 * such a type could not be returned at all — the dialog showed an empty picker
 * and the server refused every code — which left the receiver no way to send
 * an incomplete request back.
 *
 * Returns the code to record, or `null` when the type has no list.
 */
export function assertKnownReturnReason(
  returnReasonCodes: unknown,
  code: string | undefined | null,
  note?: string | null,
): string | null {
  const known = Array.isArray(returnReasonCodes)
    ? (returnReasonCodes as unknown[])
        .map(asDoc)
        .filter((reason): reason is RequiredDoc => reason !== null)
        .map((reason) => reason.code)
    : [];
  const given = code?.trim() ? code.trim() : null;

  if (!known.length) {
    if (given) {
      throw new AppError('VALIDATION_FAILED', 'เหตุผลการตีกลับไม่ถูกต้อง', [
        {
          field: 'reason_code',
          reason: 'ประเภทคำขอนี้ไม่ได้ตั้งเหตุผลตีกลับ — ไม่ต้องส่ง reason_code',
        },
      ]);
    }
    // No code to count, so the remark is the only "why" the requester gets.
    if (!note?.trim()) {
      throw new AppError('VALIDATION_FAILED', 'ต้องระบุเหตุผลการตีกลับ', [
        { field: 'note', reason: 'required' },
      ]);
    }
    return null;
  }

  if (given && known.includes(given)) return given;

  throw new AppError('VALIDATION_FAILED', 'เหตุผลการตีกลับไม่ถูกต้อง', [
    { field: 'reason_code', reason: `ต้องเป็นหนึ่งใน: ${known.join(', ')}` },
  ]);
}

/**
 * REQ-03: an attached document must name a code the type actually asks for.
 *
 * Accepting anything looks harmless until it isn't: a caller that mistypes
 * `quotation` for `QUOTE_DRAFT` gets a stored row, believes the requirement is
 * met, and then hits "เอกสารบังคับยังไม่ครบ" at submit with nothing on screen
 * explaining why. Failing at the point of attachment names the mistake while
 * the user is still looking at it.
 *
 * An absent code is fine — that is an extra file, which REQ-03 allows.
 */
export function assertKnownDocCode(
  requiredDocs: unknown,
  code: string | undefined,
): void {
  if (code === undefined) return;

  const known = Array.isArray(requiredDocs)
    ? (requiredDocs as unknown[])
        .map(asDoc)
        .filter((doc): doc is RequiredDoc => doc !== null)
        .map((doc) => doc.code)
    : [];

  if (known.includes(code)) return;

  throw new AppError('VALIDATION_FAILED', 'รหัสเอกสารไม่ถูกต้อง', [
    {
      field: 'doc_code',
      reason: known.length
        ? `ต้องเป็นหนึ่งใน: ${known.join(', ')} หรือเว้นว่างสำหรับเอกสารเพิ่มเติม`
        : 'ประเภทคำขอนี้ไม่ได้กำหนดรายการเอกสาร',
    },
  ]);
}

/**
 * REQ-01: a form schema an admin authored must be one this system can use.
 *
 * Not a JSON Schema validator — it checks the three things the code actually
 * reads, because those are the ones whose absence produces a type that looks
 * saved and then fails at submit:
 *
 * - `properties` must exist, or the form renders empty
 * - every name in `required` must be a real property, or `assertSubmittable`
 *   demands a field the screen never shows and the request can never be sent
 * - a required document code must be unique, or the same document is asked
 *   for twice and satisfied once
 */
export function assertUsableFormSchema(
  schema: unknown,
  requiredDocs?: readonly { code: string; name: string; required?: boolean }[],
): void {
  const parsed = asSchema(schema);
  const details: ErrorDetail[] = [];

  if (!parsed?.properties || Object.keys(parsed.properties).length === 0) {
    details.push({
      field: 'form_schema.properties',
      reason: 'ต้องมีอย่างน้อยหนึ่งฟิลด์',
    });
  }

  for (const name of parsed?.required ?? []) {
    if (!parsed?.properties?.[name]) {
      details.push({
        field: 'form_schema.required',
        reason: `"${name}" ไม่มีอยู่ใน properties`,
      });
    }
  }

  details.push(...unusableTables(parsed));
  details.push(...unusableFields(parsed, 'form_schema.properties'));
  // CD-80 — a formula that names a missing field would compute nothing.
  details.push(...computedFieldProblems(parsed));

  const codes = (requiredDocs ?? []).map((doc) => doc.code);
  const duplicate = codes.find((code, i) => codes.indexOf(code) !== i);

  if (duplicate) {
    details.push({
      field: 'required_docs',
      reason: `รหัสเอกสารซ้ำ: ${duplicate}`,
    });
  }

  if (!details.length) return;

  throw new AppError('VALIDATION_FAILED', 'โครงสร้างฟอร์มไม่ถูกต้อง', details);
}

export interface SubRequestTypeRule {
  readonly code: string;
  readonly required: boolean;
}

/** A type's sub-request checklist: no self, no repeats, only codes that exist. */
export function assertUsableSubRequestTypes(
  ownCode: string,
  items: readonly SubRequestTypeRule[],
  knownCodes: readonly string[],
): void {
  const details: ErrorDetail[] = [];
  const seen = new Set<string>();

  for (const { code } of items) {
    if (code === ownCode) {
      details.push({
        field: 'sub_request_types',
        reason: `อ้างถึงตัวเอง: ${code}`,
      });
    } else if (seen.has(code)) {
      details.push({
        field: 'sub_request_types',
        reason: `ประเภทซ้ำ: ${code}`,
      });
    } else if (!knownCodes.includes(code)) {
      details.push({
        field: 'sub_request_types',
        reason: `ไม่พบประเภท: ${code}`,
      });
    }
    seen.add(code);
  }

  if (!details.length) return;

  throw new AppError('VALIDATION_FAILED', 'รายการคำขอย่อยไม่ถูกต้อง', details);
}

/**
 * Checklist codes to warn about (`required`) with no child of that type — one
 * that was cancelled or not approved does not count (24 ธ.ค. 2569).
 */
export function missingRequiredSubRequests(
  items: readonly SubRequestTypeRule[],
  children: readonly { typeCode: string; status: string }[],
): string[] {
  return items
    .filter((item) => item.required)
    .filter(
      (item) =>
        !children.some(
          (child) =>
            child.typeCode === item.code &&
            child.status !== 'cancelled' &&
            child.status !== 'rejected',
        ),
    )
    .map((item) => item.code);
}

/** Choices, formats and boolean labels the renderers read — checked at save, columns included. */
function unusableFields(
  parsed: FormSchema | null,
  path: string,
): ErrorDetail[] {
  const details: ErrorDetail[] = [];

  for (const [name, property] of Object.entries(parsed?.properties ?? {})) {
    const field = `${path}.${name}`;

    if (property.enum !== undefined) {
      const options = Array.isArray(property.enum) ? property.enum : [];
      const invalid =
        !options.length ||
        options.some((option) => typeof option !== 'string' || !option.trim());
      if (invalid) {
        details.push({
          field,
          reason: 'ตัวเลือกต้องมีอย่างน้อยหนึ่งค่าและเป็นข้อความ',
        });
      } else if (new Set(options).size !== options.length) {
        details.push({ field, reason: 'ตัวเลือกซ้ำกัน' });
      }
    }

    if (
      property.format !== undefined &&
      !(FORM_FIELD_FORMATS as readonly string[]).includes(property.format)
    ) {
      details.push({ field, reason: `ไม่รู้จักรูปแบบ "${property.format}"` });
    }

    if (
      property['x-width'] !== undefined &&
      !isFormFieldWidth(property['x-width'])
    ) {
      details.push({
        field,
        reason: `x-width ต้องเป็น ${FORM_FIELD_WIDTHS.join(' / ')}`,
      });
    }

    for (const key of ['x-true-label', 'x-false-label'] as const) {
      if (property[key] !== undefined && typeof property[key] !== 'string') {
        details.push({ field, reason: `${key} ต้องเป็นข้อความ` });
      }
    }

    if (property.type === 'array' && property.items) {
      details.push(...unusableFields(property.items, `${field}.items`));
    }
  }

  return details;
}

/**
 * What makes a table field unusable, checked when the admin saves it.
 *
 * Same principle as the rules above: only the things the code actually reads,
 * because those are the ones whose absence produces a type that looks saved
 * and then fails at submit — or worse, renders a table with no columns and no
 * explanation.
 *
 * **One level.** A table inside a table is refused: the submit screen draws a
 * grid of inputs and has nowhere to put a second grid inside a cell, and the
 * masking interceptor walks one level into rows for the same reason. Allowing
 * it in the schema while nothing downstream could handle it would be a type
 * that saves and then cannot be filled in.
 */
function unusableTables(parsed: FormSchema | null): ErrorDetail[] {
  const details: ErrorDetail[] = [];

  for (const [name, property] of Object.entries(parsed?.properties ?? {})) {
    if (property.type !== 'array') continue;

    const columns = tableOf(property);

    if (!columns?.properties || !Object.keys(columns.properties).length) {
      details.push({
        field: `form_schema.${name}.items`,
        reason: 'ตารางต้องมีอย่างน้อยหนึ่งคอลัมน์',
      });
      continue;
    }

    for (const column of columns.required ?? []) {
      if (columns.properties[column]) continue;

      details.push({
        field: `form_schema.${name}.items.required`,
        reason: `"${column}" ไม่มีอยู่ในคอลัมน์ของตาราง`,
      });
    }

    for (const [column, spec] of Object.entries(columns.properties)) {
      if (spec.type !== 'array') continue;

      details.push({
        field: `form_schema.${name}.items.${column}`,
        reason: 'ตารางซ้อนในตารางไม่รองรับ',
      });
    }

    if (
      property.maxItems !== undefined &&
      (!Number.isInteger(property.maxItems) || property.maxItems < 1)
    ) {
      details.push({
        field: `form_schema.${name}.maxItems`,
        reason: 'จำนวนแถวสูงสุดต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป',
      });
    }
  }

  return details;
}
