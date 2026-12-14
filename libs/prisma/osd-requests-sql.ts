/**
 * OSD's old requests from the fourteen 2569 Request Logs (`01_REQUEST_LOG` +
 * `02_ACTION_LOG`) as SQL for prod, which this machine cannot reach.
 *
 *   yarn osd:requests-sql
 *
 * Writes `20-requests.sql`, `20-requests-check.sql`, `20-requests-rollback.sql`
 * and `20-requests-report.md`. The SQL carries codes only (employee codes, type
 * codes, the department's own request numbers) and resolves them on the target
 * at run time, so it never assumes an id. It only INSERTs, and UPDATEs only rows
 * it inserted; a second run inserts nothing (keyed on `formData.source_request_id`
 * and each event's `data.source_ref`). No SLA clock, approval case or
 * notification is created. Rules and their reasons: the approved plan of 12 ธ.ค. 2569.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { formatRunNumber, periodKeyOf } from '../share/src/run-number/run-number-format';
import { RUN_NUMBER_FALLBACK } from '../share/src/run-number/run-number-fallback';
import type { RunNumberContext, RunNumberFormat } from '../share/src/run-number/run-number.types';
import { SNAPSHOT_PATH, type OsdSnapshot } from './osd-snapshot';
import { lit } from './osd-snapshot-sql';
import { REQUEST_LOG_DIR, type Row } from './request-log-source';

const OUT_DIR = join(dirname(SNAPSHOT_PATH), 'sql');
export const IMPORT_ACTOR = 'import:request-log-2569';

/** OSD's REQUEST setting as `22a-run-number-settings.sql` writes it; the guard refuses a database without it. */
export const REQUEST_NUMBER: RunNumberFormat = RUN_NUMBER_FALLBACK.REQUEST;

// ---------------------------------------------------------------- reading

/** Columns by header text, because RND's sheet has an extra `Email` column at H. */
const REQUEST_HEADERS: Record<string, string> = {
  'เลขที่คำขอ': 'id',
  'รหัสประเภท': 'type',
  'รหัสพนักงานผู้ขอ': 'requester',
  'เรื่องที่ขอ': 'subject',
  'วัตถุประสงค์': 'objective',
  'ความต้องการ / สิ่งที่ต้องการ': 'requirement_detail',
  'ผลลัพธ์ที่คาดหวัง': 'expected_outcome',
  'ลูกค้า / โครงการ': 'customer_project',
  'ศูนย์ต้นทุน': 'cost_center',
  'มูลค่า (บาท)': 'amount',
  'ความเร่งด่วน': 'priority',
  'ช่องทางที่รับเรื่อง': 'source_channel',
  'วันที่ส่งคำขอ': 'submitted_date',
  'วันที่ต้องการได้รับ': 'needed_by_date',
  'วันครบกำหนด': 'due_date',
  'สถานะปัจจุบัน': 'status',
  'ขณะนี้อยู่ที่ใคร': 'current_owner_name',
  'ผู้รับผิดชอบที่แผนกปลายทาง': 'assignee',
  'วันที่ปิดคำขอ': 'closed_date',
  'สรุปผลการดำเนินการ': 'result_summary',
  'เลขที่เอกสารอ้างอิง': 'legacy_doc_no',
  'เลขที่คำขอให้ทำจากระบบการทำงานเดิม': 'target_system_ref',
  'คำขอต้นเรื่อง (เลขที่)': 'parent_request_id',
  'บันทึกย้อนหลัง': 'is_backfill',
  'หมายเหตุ': 'remark',
  'วันที่บันทึก': 'recorded_at',
};

const ACTION_HEADERS: Record<string, string> = {
  'เลขที่คำขอ': 'id',
  'รหัสพนักงานผู้ดำเนินการ': 'actor',
  'ชื่อผู้ดำเนินการ': 'actor_name',
  'แผนกผู้ดำเนินการ': 'actor_dept',
  'ตำแหน่ง / บทบาท': 'actor_role',
  'ประเภทการดำเนินการ': 'action',
  'วันที่ดำเนินการ': 'action_date',
  'ความเห็น / บันทึก': 'comment',
  'รับมอบอำนาจจาก': 'delegated_from',
  'หมายเหตุ': 'remark',
};

/** One data row, read by field name. */
export interface SheetRow {
  readonly file: string;
  readonly row: number;
  readonly text: (field: string) => string;
  /** `YYYY-MM-DD` when the extractor resolved the cell to a date. */
  readonly date: (field: string) => string | null;
}

const squash = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Rows of one sheet with fields mapped through the header row (row 4). */
export function readSheet(file: string, rows: Row[], headers: Record<string, string>): SheetRow[] {
  const header = rows.find((r) => r.row === 4);
  if (!header) throw new Error(`${file}: ไม่มีแถวหัวตาราง (แถว 4)`);
  const column: Record<string, string> = {};
  for (const [letter, label] of Object.entries(header.cells)) {
    const field = headers[squash(label)];
    if (field) column[field] = letter;
  }
  const missing = [...new Set(Object.values(headers))].filter((f) => !column[f]);
  if (missing.length) throw new Error(`${file}: หาคอลัมน์ไม่เจอ ${missing.join(', ')}`);

  return rows
    .filter((r) => r.row >= 6)
    .map((r) => ({
      file,
      row: r.row,
      text: (field: string) => squash(r.cells[column[field]]),
      date: (field: string) => r.dates?.[column[field]] ?? null,
    }));
}

export interface Logs {
  readonly requests: SheetRow[];
  readonly actions: SheetRow[];
}

export function readLogs(dir: string): Logs {
  const requests: SheetRow[] = [];
  const actions: SheetRow[] = [];
  for (const book of readdirSync(dir).sort()) {
    const file = book.split('_')[0];
    // The extractor writes `Row[]`; scripts/extract-request-log.py is the contract.
    const sheet = (name: string) => JSON.parse(readFileSync(join(dir, book, `${name}.json`), 'utf8')) as Row[];
    requests.push(...readSheet(file, sheet('01_REQUEST_LOG'), REQUEST_HEADERS).filter((r) => r.text('subject')));
    actions.push(...readSheet(file, sheet('02_ACTION_LOG'), ACTION_HEADERS).filter((r) => r.text('action')));
  }
  return { requests, actions };
}

// ---------------------------------------------------------------- rules

/** `REQ-BSC-000011 ` → `REQ-BSC-00011`: the departments' numbers are five digits. */
export function normalizeSourceId(value: string): string {
  const id = value.trim().toUpperCase();
  const m = /^(REQ-[A-Z]+-)0*(\d+)$/.exec(id);
  return m ? `${m[1]}${m[2].padStart(5, '0')}` : id;
}

/** `CR-03 · Enquiry…`, `HR-04 . ขอเปิดสิทธิ์`, `PC-05 เปิด PR` → the code; `''` when there is none. */
export function typeCodeOf(value: string): string {
  return /^([A-Z]{2}-\d{2})\b/.exec(value.trim().toUpperCase())?.[1] ?? '';
}

/** `EMP-035 · นาย…` / `emp-123` / `Consult-005` → upper-case code; `''` for a typed name. */
export function employeeCodeOf(value: string): string {
  return /^((?:EMP|CONSULT)-\d+)\b/i.exec(value.trim())?.[1].toUpperCase() ?? '';
}

export type ImportStatus =
  | 'submitted'
  | 'in_progress'
  | 'on_hold'
  | 'returned'
  | 'approved'
  | 'completed'
  | 'closed'
  | 'rejected'
  | 'cancelled';

export const OPEN: readonly ImportStatus[] = ['submitted', 'in_progress', 'on_hold', 'returned', 'approved'];

const STATUS: Record<string, ImportStatus> = {
  SUBMITTED: 'submitted',
  IN_PROGRESS: 'in_progress',
  ON_HOLD: 'on_hold',
  RETURNED: 'returned',
  APPROVED: 'approved',
  // No matrix exists for these types, so nothing could decide it: the work goes on.
  PENDING_APPROVAL: 'in_progress',
  COMPLETED: 'completed',
  CLOSED: 'closed',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
};

/** Blank → `completed` when a close date exists, else `submitted`; an unknown word → null. */
export function fillStatus(raw: string, closedOn: string | null): { status: ImportStatus; filled: boolean } | null {
  if (!raw) return { status: closedOn ? 'completed' : 'submitted', filled: true };
  const status = STATUS[raw.toUpperCase()];
  return status ? { status, filled: false } : null;
}

/**
 * Submitted date per row of one file, in sheet order: the row's own, else its
 * recorded date, else the nearest earlier row's (the next row's for the top of
 * the sheet). Borrowed dates are marked estimated.
 */
export function fillSubmittedDates(rows: SheetRow[]): Map<number, { date: string; estimated: boolean }> {
  const own = rows.map((r) => r.date('submitted_date') ?? r.date('recorded_at'));
  const out = new Map<number, { date: string; estimated: boolean }>();
  rows.forEach((r, i) => {
    if (own[i]) {
      out.set(r.row, { date: own[i] as string, estimated: false });
      return;
    }
    const before = own.slice(0, i).reverse().find(Boolean);
    const after = own.slice(i + 1).find(Boolean);
    const date = before ?? after;
    if (date) out.set(r.row, { date, estimated: true });
  });
  return out;
}

/** `REQ-OSD-CR-01-2608` and `202608`: everything but the sequence, which the target's counter hands out. */
export function numberParts(typeCode: string, isoDate: string, companyPrefix: string): { prefix: string; periodKey: string } {
  if (!REQUEST_NUMBER.pattern.endsWith('{SEQ}')) throw new Error('{SEQ} must end the pattern');
  const at = bangkok(isoDate);
  const ctx: RunNumberContext = { companyId: '', companyCode: '', companyPrefix, docType: 'REQUEST', scopeKey: typeCode, at };
  const prefix = formatRunNumber({ ...REQUEST_NUMBER, pattern: REQUEST_NUMBER.pattern.replace('{SEQ}', '') }, ctx, 0);
  return { prefix, periodKey: periodKeyOf(REQUEST_NUMBER.resetPeriod, at) };
}

/** A typed Thai name compared without title or spaces: `นาย สมชาย ใจดี` = `สมชายใจดี`. */
export const nameKeySql = (sql: string): string =>
  `lower(regexp_replace(regexp_replace(${sql}, '^\\s*(นางสาว|นาง|นาย|น\\.ส\\.|คุณ)\\s*', ''), '\\s+', '', 'g'))`;

const bangkok = (isoDate: string, time = '00:00:00'): Date => new Date(`${isoDate}T${time}+07:00`);

/** Action words the timeline already labels; anything else is shown as written. */
const EVENT_TYPE: Record<string, string> = {
  RECEIVED: 'RECEIVED',
  ASSIGNED: 'ASSIGNED',
  HANDOVER: 'HANDOVER',
  COMPLETED: 'request.completed',
  ON_HOLD: 'request.held',
  RETURNED: 'request.returned',
  APPROVED: 'request.review.approve',
  REJECTED: 'request.review.reject',
  CANCELLED: 'request.cancelled',
};

/** Where an ACTION_LOG-only request stands, from its last action. */
const STATUS_AFTER: Record<string, ImportStatus> = {
  COMPLETED: 'completed',
  ON_HOLD: 'on_hold',
  RETURNED: 'returned',
  REJECTED: 'rejected',
  APPROVED: 'approved',
  CANCELLED: 'cancelled',
};

// ---------------------------------------------------------------- model

export interface LegacyRequest {
  readonly key: string;
  readonly file: string;
  readonly row: number;
  readonly typeCode: string;
  readonly requesterEmp: string;
  /** Employee code to look up; '' for none. */
  readonly receiverEmp: string;
  /** X typed as a name: matched to one OSD user's name when the code finds nobody. */
  readonly receiverName: string | null;
  /** Where the receiver came from when not X's EMP- code; written to `formData.receiver_from`. */
  readonly receiverFrom: 'action_log' | 'column_x' | null;
  readonly status: ImportStatus;
  readonly submittedAt: string;
  readonly dueAt: string | null;
  readonly completedAt: string | null;
  readonly formData: Record<string, unknown>;
  /** AA and AC: what the receiver reports on "เสร็จงาน", per `20_FIELD_DICTIONARY`. */
  readonly receiverFormData: Record<string, unknown>;
  readonly parentKey: string | null;
  readonly prefix: string;
  readonly periodKey: string;
  readonly fromActionLog: boolean;
}

export interface LegacyEvent {
  readonly key: string;
  readonly sourceRef: string;
  readonly type: string;
  readonly actorEmp: string;
  readonly actorLabel: string;
  readonly at: string | null;
  readonly data: Record<string, unknown>;
}

export interface Note {
  readonly file: string;
  readonly row: number;
  readonly ref: string;
  readonly note: string;
}

export interface Plan {
  readonly requests: LegacyRequest[];
  readonly events: LegacyEvent[];
  readonly skipped: Note[];
  readonly filled: Note[];
  readonly totalRows: number;
}

const FORM_FIELDS = [
  'subject',
  'objective',
  'requirement_detail',
  'expected_outcome',
  'customer_project',
  'cost_center',
  'priority',
  'source_channel',
  'legacy_doc_no',
  'is_backfill',
  'remark',
] as const;

function formDataOf(r: SheetRow, key: string, estimated: boolean): Record<string, unknown> {
  const data: Record<string, unknown> = { source_request_id: key };
  for (const field of FORM_FIELDS) {
    const value = r.text(field);
    if (value) data[field] = value;
  }
  const amount = Number(r.text('amount').replace(/,/g, ''));
  if (r.text('amount') && Number.isFinite(amount)) data.amount = amount;
  const neededBy = r.date('needed_by_date');
  if (neededBy) data.needed_by_date = neededBy;
  data.source_file = r.file;
  data.source_row = r.row;
  if (estimated) data.date_estimated = true;
  return data;
}

/** AA and AC go to the receiver's form; W, X and AA never reach the requester's (`RECEIVER_SIDE_FIELDS`). */
function receiverFormDataOf(r: SheetRow): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  const summary = r.text('result_summary');
  if (summary) data.result_summary = summary;
  const systemRef = r.text('target_system_ref');
  if (systemRef) data.target_system_ref = systemRef;
  return data;
}

const RECEIVER_ACTIONS = ['COMPLETED', 'RECEIVED', 'ASSIGNED'] as const;
const byActionDate = (a: SheetRow, b: SheetRow): number =>
  (a.date('action_date') ?? '').localeCompare(b.date('action_date') ?? '') || a.row - b.row;

/** Who handled it in `02_ACTION_LOG`: whoever completed, else received, else assigned it — never the requester. */
export function receiverFromActions(requesterEmp: string, acts: SheetRow[]): string {
  for (const action of RECEIVER_ACTIONS) {
    const last = acts
      .filter((a) => {
        const emp = employeeCodeOf(a.text('actor'));
        return a.text('action').toUpperCase() === action && emp && emp !== requesterEmp;
      })
      .sort(byActionDate)
      .pop();
    if (last) return employeeCodeOf(last.text('actor'));
  }
  return '';
}

/** X is "รหัส · ชื่อ" per `20_FIELD_DICTIONARY`; an EMP- code wins, then 02, then X's other code or bare name. */
export function receiverOf(assignee: string, requesterEmp: string, acts: SheetRow[]): Pick<LegacyRequest, 'receiverEmp' | 'receiverName' | 'receiverFrom'> {
  const emp = employeeCodeOf(assignee);
  if (emp) return { receiverEmp: emp, receiverName: null, receiverFrom: null };
  const [typedCode, typedName] = assignee.includes('·') ? assignee.split('·').map((s) => s.trim()) : ['', assignee.trim()];
  const fromLog = receiverFromActions(requesterEmp, acts);
  if (fromLog) return { receiverEmp: fromLog, receiverName: typedName || null, receiverFrom: 'action_log' };
  if (typedCode || typedName) return { receiverEmp: typedCode.toUpperCase(), receiverName: typedName || null, receiverFrom: 'column_x' };
  return { receiverEmp: '', receiverName: null, receiverFrom: null };
}

export type CompletedFrom = 'action_log' | 'recorded_at' | 'submitted_at';

/** A finished request with no close date (Y): last 02 COMPLETED, else the recorded date (AJ), else the submitted date — 17:00 Bangkok. */
export function estimatedCompletion(submittedAt: string, recordedAt: string | null, acts: SheetRow[]): { at: string; from: CompletedFrom } {
  const done = acts.filter((a) => a.text('action').toUpperCase() === 'COMPLETED' && a.date('action_date')).sort(byActionDate).pop();
  const doneOn = done?.date('action_date');
  if (doneOn) return { at: bangkok(doneOn, '17:00:00').toISOString(), from: 'action_log' };
  if (recordedAt) return { at: bangkok(recordedAt, '17:00:00').toISOString(), from: 'recorded_at' };
  const submittedDay = new Date(Date.parse(submittedAt) + 7 * 3_600_000).toISOString().slice(0, 10);
  return { at: bangkok(submittedDay, '17:00:00').toISOString(), from: 'submitted_at' };
}

/** Fills a completed/closed request's missing completion date and marks it estimated. */
function withCompletion(q: LegacyRequest, recordedAt: string | null, acts: SheetRow[]): LegacyRequest {
  if (q.completedAt || (q.status !== 'completed' && q.status !== 'closed')) return q;
  const { at, from } = estimatedCompletion(q.submittedAt, recordedAt, acts);
  return { ...q, completedAt: at, formData: { ...q.formData, completed_at_estimated: true, completed_at_from: from } };
}

/** `02_ACTION_LOG` rows per request number. */
function actionsByKey(logs: Logs): Map<string, SheetRow[]> {
  const out = new Map<string, SheetRow[]>();
  for (const a of logs.actions) {
    const key = normalizeSourceId(a.text('id'));
    out.set(key, [...(out.get(key) ?? []), a]);
  }
  return out;
}

/** Turns the sheets into what the SQL loads, plus every row it skipped or filled in, with why. */
export function planImport(logs: Logs, companyPrefix: string): Plan {
  const skipped: Note[] = [];
  const filled: Note[] = [];
  const requests: LegacyRequest[] = [];
  const keys = new Map<string, number>();
  const actions = actionsByKey(logs);

  const byFile = new Map<string, SheetRow[]>();
  for (const r of logs.requests) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  const dates = new Map<string, { date: string; estimated: boolean }>();
  for (const [file, rows] of byFile) {
    for (const [row, d] of fillSubmittedDates(rows)) dates.set(`${file}:${row}`, d);
  }

  for (const r of logs.requests) {
    const raw = normalizeSourceId(r.text('id'));
    const ref = raw || '—';
    const skip = (note: string) => skipped.push({ file: r.file, row: r.row, ref, note });
    const fill = (note: string) => filled.push({ file: r.file, row: r.row, ref, note });
    if (!raw) {
      skip('ไม่มีเลขที่คำขอ');
      continue;
    }
    const typeCode = typeCodeOf(r.text('type'));
    if (!typeCode) {
      skip('ไม่มีประเภทคำขอ');
      continue;
    }
    const requesterEmp = employeeCodeOf(r.text('requester'));
    if (!requesterEmp) {
      skip('ไม่มีรหัสพนักงานผู้ขอ');
      continue;
    }
    const closedOn = r.date('closed_date');
    const status = fillStatus(r.text('status'), closedOn);
    if (!status) {
      skip(`สถานะ "${r.text('status')}" ไม่อยู่ในรายการ`);
      continue;
    }
    const submitted = dates.get(`${r.file}:${r.row}`);
    if (!submitted) {
      skip('ไม่มีวันที่ส่งและไม่มีแถวอื่นในไฟล์ให้ยืมวันที่');
      continue;
    }

    const seen = (keys.get(raw) ?? 0) + 1;
    keys.set(raw, seen);
    const key = seen === 1 ? raw : `${raw}-${seen}`;
    if (seen > 1) fill(`เลขที่คำขอซ้ำในไฟล์ — ใบนี้ใช้ ${key}`);
    if (status.filled) fill(`สถานะว่าง → ${status.status}`);
    if (submitted.estimated) fill(`ไม่มีวันที่ส่ง → ใช้ ${submitted.date} จากแถวข้างเคียง`);
    if (r.text('subject').length > 200) fill('เรื่องยาวเกิน 200 ตัวอักษร (ลงเต็ม)');

    const parent = normalizeSourceId(r.text('parent_request_id'));
    const { prefix, periodKey } = numberParts(typeCode, submitted.date, companyPrefix);
    const acts = actions.get(raw) ?? [];
    const request: LegacyRequest = {
      key,
      file: r.file,
      row: r.row,
      typeCode,
      requesterEmp,
      ...receiverOf(r.text('assignee'), requesterEmp, acts),
      status: status.status,
      submittedAt: bangkok(submitted.date).toISOString(),
      dueAt: r.date('due_date') ? bangkok(r.date('due_date') as string, '23:59:59').toISOString() : null,
      completedAt: closedOn && !OPEN.includes(status.status) ? bangkok(closedOn, '17:00:00').toISOString() : null,
      formData: formDataOf(r, key, submitted.estimated),
      receiverFormData: receiverFormDataOf(r),
      parentKey: parent && parent !== raw ? parent : null,
      prefix,
      periodKey,
      fromActionLog: false,
    };
    requests.push(withCompletion(request, r.date('recorded_at'), acts));
  }

  const known = new Set(requests.map((q) => q.key));
  for (const q of requests) {
    if (q.parentKey && !known.has(q.parentKey)) {
      filled.push({ file: q.file, row: q.row, ref: q.key, note: `คำขอต้นเรื่อง "${q.parentKey}" ไม่มีในไฟล์ใด — ไม่ได้ลิงก์` });
    }
  }

  const actionOnly = actionOnlyRequests(logs, requests, companyPrefix, skipped, filled);
  const all = [...requests, ...actionOnly];
  const events = eventsOf(logs, new Set(all.map((q) => q.key)), skipped);

  return {
    requests: all.map((q) => (q.parentKey && !known.has(q.parentKey) ? { ...q, parentKey: null } : q)),
    events,
    skipped,
    filled,
    totalRows: logs.requests.length,
  };
}

/** The type a department raises most in `01_REQUEST_LOG`, by the prefix of its numbers. */
function usualTypes(requests: LegacyRequest[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const q of requests) {
    const dept = q.key.split('-')[1] ?? '';
    const byType = counts.get(dept) ?? new Map<string, number>();
    byType.set(q.typeCode, (byType.get(q.typeCode) ?? 0) + 1);
    counts.set(dept, byType);
  }
  return new Map([...counts].map(([dept, byType]) => [dept, [...byType].sort((a, b) => b[1] - a[1])[0][0]]));
}

/** Numbers only ACTION_LOG mentions: first actor asks, the department's usual type, first comment as subject. */
function actionOnlyRequests(
  logs: Logs,
  requests: LegacyRequest[],
  companyPrefix: string,
  skipped: Note[],
  filled: Note[],
): LegacyRequest[] {
  const known = new Set(requests.map((q) => q.key));
  const groups = new Map<string, SheetRow[]>();
  for (const a of logs.actions) {
    const key = normalizeSourceId(a.text('id'));
    if (!key || known.has(key)) continue;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const usual = usualTypes(requests);
  const out: LegacyRequest[] = [];
  for (const [key, rows] of groups) {
    const ordered = [...rows].sort((a, b) => (a.date('action_date') ?? '9').localeCompare(b.date('action_date') ?? '9') || a.row - b.row);
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    const skip = (note: string) => skipped.push({ file: first.file, row: first.row, ref: key, note: `ACTION_LOG: ${note}` });
    const requesterEmp = employeeCodeOf(first.text('actor'));
    if (!requesterEmp) {
      skip('ผู้ดำเนินการคนแรกไม่มีรหัสพนักงาน');
      continue;
    }
    const dept = /^REQ-([A-Z]+)-/.exec(key)?.[1] ?? first.text('actor_dept').toUpperCase();
    const typeCode = usual.get(dept) ?? '';
    if (!typeCode) {
      skip(`แผนก "${dept}" ไม่มีคำขอในชีต 01 ให้ใช้เป็นประเภท`);
      continue;
    }
    const startedOn = ordered.map((a) => a.date('action_date')).find(Boolean);
    if (!startedOn) {
      skip('ไม่มีวันที่ดำเนินการเลย');
      continue;
    }
    const status = STATUS_AFTER[last.text('action').toUpperCase()] ?? 'in_progress';
    const endedOn = last.date('action_date');
    const subject = ordered.map((a) => a.text('comment')).find(Boolean) ?? key;
    const { prefix, periodKey } = numberParts(typeCode, startedOn, companyPrefix);
    filled.push({ file: first.file, row: first.row, ref: key, note: `เปิดจาก ACTION_LOG (${rows.length} รายการ) · ประเภท ${typeCode} · สถานะ ${status}` });
    const request: LegacyRequest = {
      key,
      file: first.file,
      row: first.row,
      typeCode,
      requesterEmp,
      ...receiverOf('', requesterEmp, rows),
      status,
      submittedAt: bangkok(startedOn).toISOString(),
      dueAt: null,
      completedAt: !OPEN.includes(status) && endedOn ? bangkok(endedOn, '17:00:00').toISOString() : null,
      formData: {
        source_request_id: key,
        subject: subject.slice(0, 500),
        source_file: first.file,
        source_row: first.row,
        opened_from_action_log: true,
      },
      receiverFormData: {},
      parentKey: null,
      prefix,
      periodKey,
      fromActionLog: true,
    };
    out.push(withCompletion(request, null, rows));
  }
  return out;
}

function eventsOf(logs: Logs, keys: Set<string>, skipped: Note[]): LegacyEvent[] {
  const events: LegacyEvent[] = [];
  for (const a of logs.actions) {
    const key = normalizeSourceId(a.text('id'));
    if (!keys.has(key)) {
      skipped.push({ file: a.file, row: a.row, ref: key || '—', note: 'ACTION_LOG: ผูกกับคำขอที่ลงไม่ได้' });
      continue;
    }
    const action = a.text('action').toUpperCase();
    const date = a.date('action_date');
    events.push({
      key,
      sourceRef: `${a.file}:02:${a.row}`,
      type: EVENT_TYPE[action] ?? action,
      actorEmp: employeeCodeOf(a.text('actor')),
      actorLabel: a.text('actor_name') || a.text('actor') || 'import',
      at: date ? bangkok(date, '12:00:00').toISOString() : null,
      data: {
        legacy_action: action,
        comment: a.text('comment') || null,
        actor_dept_code: a.text('actor_dept') || null,
        actor_role: a.text('actor_role') || null,
        delegated_from: a.text('delegated_from') || null,
        remark: a.text('remark') || null,
        source_ref: `${a.file}:02:${a.row}`,
      },
    });
  }
  return events;
}

// ---------------------------------------------------------------- SQL

export interface RequestsSql {
  readonly sql: string;
  readonly check: string;
  readonly rollback: string;
}

const values = (rows: string[][]): string => rows.map((r) => `  (${r.join(', ')})`).join(',\n');

export function requestsSql(plan: Plan, companyId: string, companyPrefix: string, now: string): RequestsSql {
  const types = [...new Set(plan.requests.map((q) => q.typeCode))].sort();
  const company = lit(companyId);
  const marker = lit(IMPORT_ACTOR);

  const guard = `DO $$
DECLARE missing text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "companies" WHERE "id" = ${company} AND "code" = 'OSD' AND "docPrefix" = ${lit(companyPrefix)}) THEN
    RAISE EXCEPTION 'บริษัท OSD (id ${companyId}, prefix ${companyPrefix}) ไม่ตรงกับฐานนี้ — หยุด ไม่เขียนอะไร';
  END IF;
  SELECT string_agg(c, ', ') INTO missing FROM unnest(ARRAY[${types.map(lit).join(', ')}]) AS c
   WHERE NOT EXISTS (SELECT 1 FROM "request_types" t JOIN "request_type_companies" tc ON tc."requestTypeId" = t."id"
                      WHERE t."code" = c AND t."active" AND tc."companyId" = ${company} AND tc."active");
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'ประเภทคำขอยังไม่มี/ปิดอยู่ใน OSD: % — รัน 16 และ 19 ก่อน — หยุด ไม่เขียนอะไร', missing;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "run_number_settings" s WHERE s."companyId" = ${company} AND s."docType" = 'REQUEST' AND s."scopeKey" = '*' AND s."active") THEN
    RAISE EXCEPTION 'OSD ยังไม่มี run_number_settings ของคำขอ — รัน 22a-run-number-settings.sql ก่อน — หยุด ไม่เขียนอะไร';
  END IF;
  IF EXISTS (SELECT 1 FROM "run_number_settings" s WHERE s."companyId" = ${company} AND s."docType" = 'REQUEST' AND s."active"
              AND (s."scopeKey" = '*' OR s."scopeKey" = ANY(ARRAY[${types.map(lit).join(', ')}]))
              AND (s."pattern" <> ${lit(REQUEST_NUMBER.pattern)} OR s."seqPadding" <> ${REQUEST_NUMBER.seqPadding}
                   OR s."startNumber" <> ${REQUEST_NUMBER.startNumber} OR s."resetPeriod"::text <> ${lit(REQUEST_NUMBER.resetPeriod)})) THEN
    RAISE EXCEPTION 'OSD ตั้งรูปแบบเลขคำขอไว้ต่างจาก ${REQUEST_NUMBER.pattern} — ไฟล์นี้ออกเลขแบบนั้นไม่ได้ — หยุด ไม่เขียนอะไร';
  END IF;
END $$;
`;

  const stage = `DROP TABLE IF EXISTS _legacy_requests, _legacy_events, _legacy_skipped, _legacy_ids;
CREATE TEMP TABLE _legacy_requests (
  ord int, key text, file text, "row" int, type_code text, requester_emp text, receiver_emp text,
  receiver_name text, receiver_from text,
  status text, submitted_at timestamptz, due_at timestamptz, completed_at timestamptz,
  form_data jsonb, receiver_form_data jsonb, parent_key text, number_prefix text, period_key text
);
CREATE TEMP TABLE _legacy_events (ord int, key text, source_ref text, type text, actor_emp text, actor_label text, at timestamptz, data jsonb);
CREATE TEMP TABLE _legacy_skipped (key text, file text, "row" int, reason text);
CREATE TEMP TABLE _legacy_ids (key text PRIMARY KEY, id text);
INSERT INTO _legacy_requests VALUES
${values(
  [...plan.requests]
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.file.localeCompare(b.file) || a.row - b.row)
    .map((q, i) => [
      String(i + 1),
      lit(q.key),
      lit(q.file),
      String(q.row),
      lit(q.typeCode),
      lit(q.requesterEmp),
      lit(q.receiverEmp || null),
      lit(q.receiverName),
      lit(q.receiverFrom),
      lit(q.status),
      lit(q.submittedAt),
      lit(q.dueAt),
      lit(q.completedAt),
      lit(q.formData),
      lit(q.receiverFormData),
      lit(q.parentKey),
      lit(q.prefix),
      lit(q.periodKey),
    ]),
)};
INSERT INTO _legacy_events VALUES
${values(
  plan.events.map((e, i) => [
    String(i + 1),
    lit(e.key),
    lit(e.sourceRef),
    lit(e.type),
    lit(e.actorEmp || null),
    lit(e.actorLabel),
    lit(e.at),
    lit(e.data),
  ]),
)};
`;

  const open = OPEN.map(lit).join(', ');
  const load = `DO $$
DECLARE
  r record;
  t record;
  v_requester text;
  v_unit text;
  v_receiver text;
  v_receiver_from text;
  v_fallback boolean;
  v_seq int;
  v_id text;
BEGIN
  FOR r IN SELECT * FROM _legacy_requests ORDER BY ord LOOP
    IF EXISTS (SELECT 1 FROM "requests" WHERE "companyId" = ${company} AND "formData"->>'source_request_id' = r.key) THEN
      INSERT INTO _legacy_skipped VALUES (r.key, r.file, r."row", 'มีในฐานแล้ว (รันซ้ำ)');
      CONTINUE;
    END IF;

    SELECT rt.* INTO t FROM "request_types" rt WHERE rt."code" = r.type_code;

    v_requester := NULL; v_unit := NULL;
    SELECT u."id", uc."orgUnitId" INTO v_requester, v_unit
      FROM "users" u JOIN "user_companies" uc ON uc."userId" = u."id" AND uc."companyId" = ${company}
     WHERE upper(u."employeeId") = r.requester_emp LIMIT 1;
    IF v_requester IS NULL THEN
      INSERT INTO _legacy_skipped VALUES (r.key, r.file, r."row", 'ไม่พบผู้ขอ ' || r.requester_emp || ' ในบริษัท OSD');
      CONTINUE;
    END IF;

    v_receiver := NULL; v_receiver_from := r.receiver_from; v_fallback := false;
    IF r.receiver_emp IS NOT NULL THEN
      SELECT u."id" INTO v_receiver
        FROM "users" u JOIN "user_companies" uc ON uc."userId" = u."id" AND uc."companyId" = ${company}
       WHERE upper(u."employeeId") = r.receiver_emp LIMIT 1;
    END IF;
    -- X typed as a name: exactly one OSD user by that name, or nobody.
    IF v_receiver IS NULL AND r.receiver_name IS NOT NULL THEN
      SELECT min(u."id") INTO v_receiver
        FROM "users" u JOIN "user_companies" uc ON uc."userId" = u."id" AND uc."companyId" = ${company}
       WHERE ${nameKeySql('u."displayName"')} = ${nameKeySql('r.receiver_name')}
          OR ${nameKeySql(`coalesce(u."firstName", '') || coalesce(u."lastName", '')`)} = ${nameKeySql('r.receiver_name')}
      HAVING count(DISTINCT u."id") = 1;
      IF v_receiver = v_requester THEN v_receiver := NULL; END IF;
      v_receiver_from := CASE WHEN v_receiver IS NOT NULL THEN 'column_x_name' END;
    END IF;
    IF v_receiver IS NULL AND r.status IN (${open}) THEN
      SELECT ou."managerUserId" INTO v_receiver FROM "org_units" ou WHERE ou."id" = t."receiverOrgUnitId";
      v_fallback := v_receiver IS NOT NULL;
      IF v_receiver IS NULL THEN
        INSERT INTO _legacy_skipped VALUES (r.key, r.file, r."row", 'ใบยังเปิด ไม่มีผู้รับ และแผนกรับเรื่องของ ' || r.type_code || ' ยังไม่มีหัวหน้า');
        CONTINUE;
      END IF;
    END IF;

    -- The statement run-number-service uses: concurrent submits on prod get the next number, never a taken one.
    INSERT INTO "run_number_counters" ("id", "companyId", "docType", "scopeKey", "periodKey", "lastSeq", "updatedAt")
    VALUES (gen_random_uuid(), ${company}, 'REQUEST', r.type_code, r.period_key, ${REQUEST_NUMBER.startNumber}, now())
    ON CONFLICT ("companyId", "docType", "scopeKey", "periodKey")
    DO UPDATE SET "lastSeq" = "run_number_counters"."lastSeq" + 1, "updatedAt" = now()
    RETURNING "lastSeq" INTO v_seq;

    v_id := gen_random_uuid()::text;
    INSERT INTO "requests" (
      "id", "requestNo", "requestTypeId", "typeCode", "companyId", "requesterId", "requesterOrgUnitId",
      "receiverUserId", "assigneeUserId", "receiverOrgUnitId", "status", "formData", "receiverFormData", "refType", "refId",
      "typeSnapshot", "submittedAt", "dueAt", "completedAt", "closedAt", "cancelledAt", "cancelReason",
      "createdAt", "createdBy", "updatedAt", "updatedBy"
    ) VALUES (
      v_id, r.number_prefix || lpad(v_seq::text, ${REQUEST_NUMBER.seqPadding}, '0'), t."id", r.type_code, ${company}, v_requester, v_unit,
      v_receiver,
      CASE WHEN r.status IN ('submitted', 'returned') THEN NULL ELSE v_receiver END,
      t."receiverOrgUnitId", r.status::"RequestStatus",
      r.form_data || CASE WHEN v_fallback THEN '{"receiver_from_unit_head": true}'::jsonb ELSE '{}'::jsonb END
                  || CASE WHEN v_receiver IS NOT NULL AND v_receiver_from IS NOT NULL
                          THEN jsonb_build_object('receiver_from', v_receiver_from) ELSE '{}'::jsonb END,
      r.receiver_form_data,
      'request_log', r.key,
      jsonb_build_object(
        'code', t."code", 'name', t."name", 'formSchema', t."formSchema", 'receiverFormSchema', t."receiverFormSchema",
        'requiredDocs', t."requiredDocs", 'returnReasonCodes', t."returnReasonCodes", 'approvalPolicy', t."approvalPolicy",
        'slaHours', t."slaHours", 'receiverOrgUnitId', t."receiverOrgUnitId", 'subRequestTypes', '[]'::jsonb
      ),
      r.submitted_at, r.due_at,
      CASE WHEN r.status IN ('completed', 'closed', 'rejected') THEN r.completed_at END,
      CASE WHEN r.status = 'closed' THEN r.completed_at END,
      CASE WHEN r.status = 'cancelled' THEN coalesce(r.completed_at, r.submitted_at) END,
      CASE WHEN r.status = 'cancelled' THEN coalesce(r.form_data->>'remark', 'ยกเลิกใน Request Log 2569 (ไม่ระบุเหตุผล)') END,
      r.submitted_at, ${marker}, now(), ${marker}
    );
    INSERT INTO _legacy_ids VALUES (r.key, v_id);
  END LOOP;
END $$;

-- Parent links, only between requests this run created, then each one's path root first.
UPDATE "requests" c SET "parentRequestId" = p."id"
  FROM _legacy_ids ci
  JOIN _legacy_requests l ON l.key = ci.key
  JOIN "requests" p ON p."companyId" = ${company} AND p."formData"->>'source_request_id' = l.parent_key
 WHERE c."id" = ci.id AND l.parent_key IS NOT NULL AND c."parentRequestId" IS NULL AND p."id" <> c."id";
WITH RECURSIVE chain AS (
  SELECT c."id" AS start, c."parentRequestId" AS anc, 1 AS depth
    FROM "requests" c JOIN _legacy_ids i ON i.id = c."id" WHERE c."parentRequestId" IS NOT NULL
  UNION ALL
  SELECT chain.start, p."parentRequestId", chain.depth + 1
    FROM chain JOIN "requests" p ON p."id" = chain.anc
   WHERE p."parentRequestId" IS NOT NULL AND chain.depth < 20
)
UPDATE "requests" r SET "ancestorIds" = sub.ids
  FROM (SELECT start, array_agg(anc ORDER BY depth DESC) AS ids FROM chain GROUP BY start) sub
 WHERE r."id" = sub.start AND r."id" IN (SELECT id FROM _legacy_ids);

-- Timeline: ACTION_LOG rows on the request they name, after whatever it already holds.
INSERT INTO "request_events" ("id", "requestId", "seq", "type", "actorId", "actorLabel", "data", "createdAt")
SELECT gen_random_uuid(), q."id",
       coalesce((SELECT max(x."seq") FROM "request_events" x WHERE x."requestId" = q."id"), 0)
         + row_number() OVER (PARTITION BY q."id" ORDER BY e.at NULLS LAST, e.ord),
       e.type, a."id", CASE WHEN a."id" IS NULL THEN e.actor_label END, e.data, coalesce(e.at, q."submittedAt")
  FROM _legacy_events e
  JOIN "requests" q ON q."companyId" = ${company} AND q."formData"->>'source_request_id' = e.key AND q."createdBy" = ${marker}
  LEFT JOIN LATERAL (
    SELECT u."id" FROM "users" u JOIN "user_companies" uc ON uc."userId" = u."id" AND uc."companyId" = ${company}
     WHERE upper(u."employeeId") = e.actor_emp LIMIT 1
  ) a ON true
 WHERE NOT EXISTS (SELECT 1 FROM "request_events" x WHERE x."requestId" = q."id" AND x."data"->>'source_ref' = e.source_ref);

INSERT INTO "audit_logs" ("id", "eventType", "companyId", "actorUsername", "resourceType", "resourceId", "after", "createdAt")
SELECT gen_random_uuid(), 'request.imported_bulk', ${company}, ${marker}, 'request', 'request-log-2569',
       jsonb_build_object('inserted', (SELECT count(*) FROM _legacy_ids), 'skipped', (SELECT count(*) FROM _legacy_skipped)), now()
 WHERE EXISTS (SELECT 1 FROM _legacy_ids);

SELECT (SELECT count(*) FROM _legacy_ids) AS inserted, (SELECT count(*) FROM _legacy_skipped) AS skipped;
SELECT reason, count(*) FROM _legacy_skipped GROUP BY reason ORDER BY count(*) DESC;
SELECT file, "row", key, reason FROM _legacy_skipped WHERE reason <> 'มีในฐานแล้ว (รันซ้ำ)' ORDER BY file, "row";
`;

  const header =
    `-- ${plan.requests.length} old requests + ${plan.events.length} ACTION_LOG rows from the 2569 Request Logs (yarn osd:requests-sql, ${now}).\n` +
    `-- Run after 16 and 19, with: psql -v ON_ERROR_STOP=1 -1 -f 20-requests.sql — a re-run inserts nothing.\n` +
    // Prisma keeps UTC in timestamp columns; timestamptz → timestamp follows the session zone.
    `SET TIME ZONE 'UTC';\n`;

  const codes = (list: string[]) => list.map(lit).join(', ');
  const people = [...new Set([...plan.requests.map((q) => q.requesterEmp), ...plan.requests.map((q) => q.receiverEmp).filter(Boolean)])].sort();
  const check = `-- Read-only: what 20-requests.sql would meet on this database. Safe to run any time.
SELECT 'คำขอที่ลงแล้ว' AS what, count(*)::text AS n FROM "requests" WHERE "companyId" = ${company} AND "createdBy" = ${marker}
UNION ALL SELECT 'เหตุการณ์ที่ลงแล้ว', count(*)::text FROM "request_events" e JOIN "requests" q ON q."id" = e."requestId" WHERE q."createdBy" = ${marker}
UNION ALL SELECT 'คำขอทั้งหมดของ OSD', count(*)::text FROM "requests" WHERE "companyId" = ${company};
SELECT 'ประเภทที่ยังไม่มี/ปิด' AS what, c AS code FROM unnest(ARRAY[${codes(types)}]) AS c
 WHERE NOT EXISTS (SELECT 1 FROM "request_types" t JOIN "request_type_companies" tc ON tc."requestTypeId" = t."id"
                    WHERE t."code" = c AND t."active" AND tc."companyId" = ${company} AND tc."active");
SELECT 'รหัสพนักงานที่ไม่พบใน OSD' AS what, c AS code FROM unnest(ARRAY[${codes(people)}]) AS c
 WHERE NOT EXISTS (SELECT 1 FROM "users" u JOIN "user_companies" uc ON uc."userId" = u."id" AND uc."companyId" = ${company} WHERE upper(u."employeeId") = c);
SELECT 'แผนกรับเรื่องที่ยังไม่มีหัวหน้า' AS what, t."code", ou."name" FROM "request_types" t JOIN "org_units" ou ON ou."id" = t."receiverOrgUnitId"
 WHERE t."code" = ANY(ARRAY[${codes(types)}]) AND ou."managerUserId" IS NULL ORDER BY t."code";
SELECT 'รูปแบบเลขคำขอที่ตั้งไว้' AS what, "scopeKey", "pattern", "seqPadding", "resetPeriod", "active" FROM "run_number_settings"
 WHERE "companyId" = ${company} AND "docType" = 'REQUEST';
SELECT 'ตัวนับเลขคำขอ' AS what, "scopeKey", "periodKey", "lastSeq" FROM "run_number_counters"
 WHERE "companyId" = ${company} AND "docType" = 'REQUEST' ORDER BY "periodKey", "scopeKey";
`;

  // Imported rows nobody has touched: still updated by the import, no event the import did not write, nothing hanging off them.
  const untouched = `q."companyId" = ${company} AND q."createdBy" = ${marker} AND q."updatedBy" = ${marker}
   AND NOT EXISTS (SELECT 1 FROM "request_events" x WHERE x."requestId" = q."id" AND x."data"->>'source_ref' IS NULL)
   AND NOT EXISTS (SELECT 1 FROM "request_comments" x WHERE x."requestId" = q."id")
   AND NOT EXISTS (SELECT 1 FROM "request_attachments" x WHERE x."requestId" = q."id")
   AND NOT EXISTS (SELECT 1 FROM "approval_cases" x WHERE x."requestId" = q."id")
   AND NOT EXISTS (SELECT 1 FROM "sla_clocks" x WHERE x."requestId" = q."id")
   AND NOT EXISTS (SELECT 1 FROM "requests" x WHERE x."parentRequestId" = q."id" AND x."createdBy" IS DISTINCT FROM ${marker})`;
  const rollback = `-- Undo 20-requests.sql for imported requests nobody has worked on since. Run with psql -1 -v ON_ERROR_STOP=1
-- Counters are not wound back: a number once issued is never issued again.
DROP TABLE IF EXISTS _undo;
CREATE TEMP TABLE _undo AS SELECT q."id" FROM "requests" q WHERE ${untouched};
DELETE FROM "request_events" WHERE "requestId" IN (SELECT "id" FROM _undo);
UPDATE "requests" SET "parentRequestId" = NULL WHERE "parentRequestId" IN (SELECT "id" FROM _undo) AND "id" IN (SELECT "id" FROM _undo);
DELETE FROM "requests" WHERE "id" IN (SELECT "id" FROM _undo);
SELECT count(*) AS removed FROM _undo;
SELECT count(*) AS kept_because_touched FROM "requests" WHERE "companyId" = ${company} AND "createdBy" = ${marker};
`;

  return { sql: header + guard + stage + load, check, rollback };
}

// ---------------------------------------------------------------- report

function report(plan: Plan, now: string): string {
  const byStatus = new Map<string, number>();
  for (const q of plan.requests) byStatus.set(q.status, (byStatus.get(q.status) ?? 0) + 1);
  const fromSheet = plan.requests.filter((q) => !q.fromActionLog).length;
  const sheetSkips = plan.skipped.filter((s) => !s.note.startsWith('ACTION_LOG')).length;
  const lines = [
    '# รายงานคำขอเก่า Request Log 2569 → 20-requests.sql',
    '',
    `สร้างโดย \`yarn osd:requests-sql\` เมื่อ ${now} — แก้ด้วยมือไม่มีผล`,
    '',
    '## จำนวน',
    '',
    '| รายการ | จำนวน |',
    '|---|---|',
    `| แถวในชีต 01 ที่มีเรื่องที่ขอ | ${plan.totalRows} |`,
    `| → จะลง | ${fromSheet} |`,
    `| → ข้าม | ${sheetSkips} |`,
    `| คำขอที่เปิดจาก ACTION_LOG | ${plan.requests.length - fromSheet} |`,
    `| เหตุการณ์ (ACTION_LOG) ที่จะลง | ${plan.events.length} |`,
    ...[...byStatus].sort().map(([s, n]) => `| สถานะ ${s} | ${n} |`),
    '',
    'ตัวเลขนี้คือก่อนรัน — บน prod ยังข้ามเพิ่มได้อีกถ้าหาคนไม่เจอหรือแผนกรับเรื่องไม่มีหัวหน้า (ไฟล์ 20 แสดงรายการตอนจบ และ `20-requests-check.sql` ดูได้ก่อนรัน)',
    '',
    `## แถวที่ข้าม (${plan.skipped.length})`,
    '',
    '| ไฟล์ | แถว | เลขที่คำขอ | เหตุผล |',
    '|---|---|---|---|',
    ...plan.skipped.map((s) => `| ${s.file} | ${s.row} | ${s.ref} | ${s.note} |`),
    '',
    `## แถวที่เติมค่าหรือมีหมายเหตุ (${plan.filled.length})`,
    '',
    '| ไฟล์ | แถว | เลขที่คำขอ | สิ่งที่ทำ |',
    '|---|---|---|---|',
    ...plan.filled.map((s) => `| ${s.file} | ${s.row} | ${s.ref} | ${s.note} |`),
    '',
  ];
  return lines.join('\n');
}

function main(): void {
  // JSON.parse is untyped; the file is the one osd-snapshot-export.ts wrote from this type.
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as OsdSnapshot;
  const companyId = String(snapshot.raw.company.id);
  const prefix = String(snapshot.raw.company.docPrefix);
  const now = new Date().toISOString();

  const plan = planImport(readLogs(REQUEST_LOG_DIR), prefix);
  const out = requestsSql(plan, companyId, prefix, now);
  writeFileSync(join(OUT_DIR, '20-requests.sql'), out.sql);
  writeFileSync(join(OUT_DIR, '20-requests-check.sql'), out.check);
  writeFileSync(join(OUT_DIR, '20-requests-rollback.sql'), out.rollback);
  writeFileSync(join(OUT_DIR, '20-requests-report.md'), report(plan, now));

  const fromSheet = plan.requests.filter((q) => !q.fromActionLog).length;
  const sheetSkips = plan.skipped.filter((s) => !s.note.startsWith('ACTION_LOG')).length;
  console.log(`ชีต 01: ${plan.totalRows} แถว = ลง ${fromSheet} + ข้าม ${sheetSkips}`);
  console.log(`เปิดจาก ACTION_LOG: ${plan.requests.length - fromSheet} · เหตุการณ์: ${plan.events.length} · ACTION_LOG ข้าม: ${plan.skipped.length - sheetSkips}`);
  console.log(`เติมค่า/หมายเหตุ: ${plan.filled.length} → ${OUT_DIR}`);
}

if (require.main === module) main();
