/**
 * ชนิดเอกสารที่มีเลขรัน — ค่าเดียวกับคอลัมน์ `run_number_settings."docType"`.
 * คอลัมน์เป็น text ไม่ใช่ enum: เพิ่มชนิดใหม่ต้องไม่ต้องมี migration (D-09).
 */
export const RUN_NUMBER_DOC_TYPES = [
  'REQUEST',
  'CUSTOMER',
  'LEAD',
  'OPPORTUNITY',
  'SALE_ORDER',
  'QUOTATION',
  'PROJECT',
  'ADVANCE',
  'PETTY_CASH',
  'PETTY_REPLENISH',
  'KB_ARTICLE',
  'SERVICE_PROBLEM',
  'SERVICE_REPORT',
  'CONTRACT',
  'PARTNER',
  'CAMPAIGN',
  'SOLUTION',
  'BRAND_ASSET',
  'CONTENT',
  'COMPANY_DOCUMENT',
  'CARE_CONVERSATION',
  'ACCEPTANCE_CERTIFICATE',
  'INSTALLMENT_INVOICE',
  'SERVICE_BILLING',
  'SERVICE_CLAIM',
  'SALES_HANDOVER',
  'SERVICE_HANDOVER',
  'LEAVE',
  'TIMESHEET',
  'CALL_LOG',
  'TICKET',
  'FILE',
] as const;

export type RunNumberDocType = (typeof RUN_NUMBER_DOC_TYPES)[number];

/**
 * ไฟล์แนบ — `scopeKey` คือรหัสกลุ่มเจ้าของไฟล์ (`run-number-groups.ts`).
 * ชนิดเดียวที่ไม่มีรูปแบบสำรองในโค้ด: ผู้ใช้ตั้งเอง ยังไม่ตั้ง = ยังไม่มีเลข.
 */
export const FILE_DOC_TYPE = 'FILE';

/** `audit_logs.eventType` ของเลข default ที่ออกตอนระบบเลขรันล่ม. */
export const RUN_NUMBER_DEFAULT_USED = 'run_number.default_used';

/** ชนิดที่มีรูปแบบสำรองใน `RUN_NUMBER_FALLBACK`. */
export type RunNumberFallbackDocType = Exclude<
  RunNumberDocType,
  typeof FILE_DOC_TYPE
>;

export function isRunNumberDocType(value: string): value is RunNumberDocType {
  return (RUN_NUMBER_DOC_TYPES as readonly string[]).includes(value);
}

/** ตรงกับ enum `RunNumberResetPeriod` ใน schema.prisma. */
export const RUN_NUMBER_RESET_PERIODS = [
  'none',
  'yearly',
  'monthly',
  'daily',
] as const;

export type RunNumberReset = (typeof RUN_NUMBER_RESET_PERIODS)[number];

/** ส่วนของ setting ที่การ render ต้องใช้ — ไม่ผูกกับ row ของ Prisma. */
export interface RunNumberFormat {
  readonly pattern: string;
  readonly seqPadding: number;
  readonly startNumber: number;
  readonly resetPeriod: RunNumberReset;
}

/**
 * ข้อเท็จจริงที่ผู้เรียกส่งมาให้ออกเลขหนึ่งครั้ง.
 * ทุกค่ามาจากผู้เรียก — ตารางที่เป็นแหล่งของมันเป็นของ service อื่น (§03).
 */
export interface RunNumberContext {
  readonly companyId: string;
  readonly docType: RunNumberDocType;
  /** `typeCode` ของคำขอ หรือ `*` — เป็นทั้งตัวเลือก setting และคีย์ของ counter. */
  readonly scopeKey: string;
  readonly companyPrefix: string;
  readonly companyCode: string;
  readonly at: Date;
  /** `'M:REQUEST_TYPE' → 'PS01'` */
  readonly master?: Readonly<Record<string, string>>;
}
