/**
 * Reads the JSON that `scripts/extract-request-log.py` writes.
 *
 * The importers never open the `.xlsx`. Two reasons: this repo has no xlsx
 * library and adding one is a decision for a person to make, and the extracted
 * JSON is committed — so a git diff answers "did the source data change between
 * these two import runs", which a binary workbook cannot.
 *
 * See `docs/architecture/request-raw/REQUEST_RAW_STRUCTURE.md` for what each sheet and column holds.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Prisma } from '@prisma/client';

/** One spreadsheet row. Keys are column letters, exactly as in Excel. */
export interface Row {
  /** The row number in the original sheet — import reports quote it. */
  readonly row: number;
  readonly cells: Record<string, string | number | boolean>;
  /** Columns that held a formula; the field dictionary marks these `(derived)`. */
  readonly formulas?: readonly string[];
  /** Columns whose value is an Excel date serial, resolved to `YYYY-MM-DD`. */
  readonly dates?: Record<string, string>;
}

export type Sheets = Record<string, Row[]>;

const EXTRACT_DIR = resolve(__dirname, '../../../source/extracted');

/**
 * Every sheet of one extracted workbook, keyed by sheet name.
 *
 * With no argument it picks the only workbook present, and refuses rather than
 * guessing when there is more than one — the source is meant to grow to twelve
 * departmental files, and silently importing whichever sorted first would be a
 * silent wrong answer.
 */
export function loadSheets(book?: string): Sheets {
  if (!existsSync(EXTRACT_DIR)) {
    throw new Error(
      `ไม่พบ ${EXTRACT_DIR}\n` +
        'รัน `python3 scripts/extract-request-log.py` ก่อน',
    );
  }

  const books = readdirSync(EXTRACT_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  if (!books.length) {
    throw new Error(
      `ไม่มีข้อมูลใน ${EXTRACT_DIR} — รัน \`python3 scripts/extract-request-log.py\` ก่อน`,
    );
  }

  const chosen = book ?? (books.length === 1 ? books[0] : null);
  if (!chosen) {
    throw new Error(
      `มีหลายไฟล์ใน ${EXTRACT_DIR} (${books.join(', ')}) — ` +
        'ระบุชื่อไฟล์ที่ต้องการนำเข้าเป็นอาร์กิวเมนต์',
    );
  }

  const dir = join(EXTRACT_DIR, chosen);
  const sheets: Sheets = {};

  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json') || file === '_index.json') continue;
    sheets[file.replace(/\.json$/, '')] = JSON.parse(
      readFileSync(join(dir, file), 'utf-8'),
    ) as Row[];
  }

  return sheets;
}

/** A cell as trimmed text; `''` when the cell is empty. */
export function text(row: Row, column: string): string {
  const value = row.cells[column];
  return value === undefined ? '' : String(value).trim();
}

/** A cell as a number; `null` when empty or not numeric. */
export function number(row: Row, column: string): number | null {
  const value = row.cells[column];
  if (value === undefined || value === '') return null;

  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
}

/** A cell as a date; `null` unless the extractor resolved it to a real date. */
export function date(row: Row, column: string): Date | null {
  const iso = row.dates?.[column];
  return iso ? new Date(`${iso}T00:00:00Z`) : null;
}

/**
 * The code half of a `รหัส · ชื่อ` dropdown value (validation rule ⑮).
 *
 * Returns the whole trimmed string when there is no separator, because two
 * cells in the source hold a plain name instead — the caller has to decide
 * what to do about that, and hiding it here would take the choice away.
 */
export function codePart(value: string): string {
  const [code] = value.split(' · ');
  return code.trim();
}

/** The fourteen 2569 departmental Request Logs, one extracted folder each. */
export const REQUEST_LOG_DIR =
  process.env.REQUEST_LOG_DIR ?? resolve(__dirname, '../../../source/bakdata/extracted');

const TYPE_CODE = /^[A-Z]{2}-\d{2}$/;
/** PS-01 is `PS01`, seeded with its own form by seed-presales-type.ts. */
const SKIP_TYPES = new Set(['PS-01']);

/** One sheet from every extracted workbook. */
export function sheetFromAll(dir: string, sheet: string): Row[][] {
  return readdirSync(dir)
    .map((book) => join(dir, book, `${sheet}.json`))
    .filter((file) => existsSync(file))
    // The extractor writes `Row[]`; scripts/extract-request-log.py is the contract.
    .map((file) => JSON.parse(readFileSync(file, 'utf8')) as Row[]);
}

/** The value most files agree on — two files carry a stray variant of PC-02. */
export function majority<T>(values: T[]): T {
  const counts = new Map<string, { value: T; n: number }>();
  for (const value of values) {
    const key = JSON.stringify(value);
    const entry = counts.get(key) ?? { value, n: 0 };
    entry.n += 1;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0].value;
}

export interface CatalogType {
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly owner: string;
  readonly slaDays: number | null;
  readonly workflow: string;
}

/** Every `XX-NN` row of `10_LIST_REQUEST_TYPE` across the logs, one per code. */
export function readTypes(dir: string): CatalogType[] {
  const seen = new Map<string, Omit<CatalogType, 'code'>[]>();
  for (const rows of sheetFromAll(dir, '10_LIST_REQUEST_TYPE')) {
    for (const row of rows) {
      const code = text(row, 'A');
      if (!TYPE_CODE.test(code) || SKIP_TYPES.has(code)) continue;
      const list = seen.get(code) ?? [];
      list.push({
        name: text(row, 'B').replace(/\s+/g, ' '),
        category: text(row, 'C'),
        owner: text(row, 'D'),
        slaDays: number(row, 'E'),
        workflow: text(row, 'G'),
      });
      seen.set(code, list);
    }
  }
  return [...seen].map(([code, variants]) => ({ code, ...majority(variants) }));
}

/**
 * The form every interim request was filled in on.
 *
 * §16 A2's promise is that a request type's form is configuration; this is the
 * configuration that describes `01_REQUEST_LOG`. It is the same for all forty
 * types because the departments filled in one sheet for all of them — pretending
 * each type had its own form would be inventing structure the source never had.
 *
 * Every column of `01_REQUEST_LOG` that has no column in `requests` is declared
 * here, so the value that lands in `Request.formData` is a declared field
 * rather than a loose key. `docs/architecture/request-raw/REQUEST_RAW_STRUCTURE.md` §3.1 is the
 * authority for which is which.
 */
export function interimFormSchema(): Prisma.InputJsonValue {
  return {
    type: 'object',
    required: ['subject', 'objective', 'expected_outcome', 'priority', 'source_channel'],
    properties: {
      subject: { type: 'string', title: 'เรื่องที่ขอ', maxLength: 200, 'x-order': 10 },
      objective: {
        type: 'string',
        title: 'วัตถุประสงค์',
        'x-multiline': true,
        'x-order': 20,
      },
      requirement_detail: {
        type: 'string',
        title: 'ความต้องการ / สิ่งที่ต้องการ',
        'x-multiline': true,
        'x-order': 30,
      },
      expected_outcome: {
        type: 'string',
        title: 'ผลลัพธ์ที่คาดหวัง',
        'x-multiline': true,
        'x-order': 40,
      },
      customer_project: { type: 'string', title: 'ลูกค้า / โครงการ', 'x-order': 50 },
      cost_center: { type: 'string', title: 'ศูนย์ต้นทุน', 'x-order': 60 },
      // APV-02 measures this against the matrix ceilings. It lives here rather
      // than in a column — see REQUEST_RAW_NOT_MEARGE.md ข้อ 8.
      amount: { type: 'number', title: 'มูลค่า (บาท)', minimum: 0, 'x-order': 70 },
      priority: {
        type: 'string',
        title: 'ความเร่งด่วน',
        enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'],
        'x-order': 80,
      },
      source_channel: {
        type: 'string',
        title: 'ช่องทางที่รับเรื่อง',
        enum: ['EMAIL', 'LINE', 'PAPER', 'VERBAL', 'MEETING', 'SYSTEM', 'FORM'],
        'x-order': 90,
      },
      needed_by_date: {
        type: 'string',
        title: 'วันที่ต้องการได้รับ',
        format: 'date',
        'x-order': 100,
      },
      current_owner_name: { type: 'string', title: 'ขณะนี้อยู่ที่ใคร', 'x-order': 110 },
      assignee_name: {
        type: 'string',
        title: 'ผู้รับผิดชอบที่แผนกปลายทาง',
        'x-order': 120,
      },
      result_summary: {
        type: 'string',
        title: 'สรุปผลการดำเนินการ',
        'x-multiline': true,
        'x-order': 130,
      },
      legacy_doc_no: {
        type: 'string',
        title: 'เลขที่เอกสารอ้างอิงเดิม',
        'x-order': 140,
      },
      // The department's own request number. Kept because it is how a person
      // finds this row again in their spreadsheet, and how a re-run of the
      // importer recognises a request it has already loaded.
      source_request_id: {
        type: 'string',
        title: 'เลขที่คำขอในไฟล์ต้นทาง',
        'x-order': 150,
      },
      is_backfill: {
        type: 'string',
        title: 'บันทึกย้อนหลัง',
        enum: ['Y', 'N'],
        'x-order': 160,
      },
      remark: { type: 'string', title: 'หมายเหตุ', 'x-multiline': true, 'x-order': 170 },
    },
  };
}

/** `01_REQUEST_LOG` W, X and AA: the receiver's side per `20_FIELD_DICTIONARY`, so not the requester's form. */
export const RECEIVER_SIDE_FIELDS = ['current_owner_name', 'assignee_name', 'result_summary'] as const;

/** What the receiver fills in on "เสร็จงาน": AA and AC of `01_REQUEST_LOG`, per `20_FIELD_DICTIONARY`. */
export function interimReceiverFormSchema(): Prisma.InputJsonValue {
  return {
    type: 'object',
    required: [],
    properties: {
      result_summary: { type: 'string', title: 'สรุปผลการดำเนินการ', 'x-multiline': true, 'x-order': 10 },
      target_system_ref: {
        type: 'string',
        title: 'เลขที่ในระบบปลายทาง',
        description: 'เช่น เลข PR/PO ใน Odoo หรือเลข Ticket ใน D-Service',
        'x-order': 20,
      },
    },
  };
}
