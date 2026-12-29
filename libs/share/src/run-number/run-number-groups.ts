import { FILE_DOC_TYPE, type RunNumberDocType } from './run-number.types';

/** หนึ่งแถวบนหน้าตั้งค่า = หนึ่งคู่ `docType` + `scopeKey`. */
export interface RunNumberEntry {
  readonly docType: RunNumberDocType;
  /** `*` สำหรับเลขเอกสาร, รหัสกลุ่มสำหรับไฟล์. */
  readonly scopeKey: string;
  readonly label: string;
  /** ตั้งรูปแบบเฉพาะประเภทคำขอได้ (`scopeKey` = `typeCode`). */
  readonly perRequestType?: boolean;
}

/** แท็บบนหน้าตั้งค่า เรียงตามที่แสดง. */
export const RUN_NUMBER_AREAS = {
  GENERAL: 'งานกลาง',
  SALES: 'งานขาย',
  CONTRACT: 'สัญญาและ Pre-Sales',
  DELIVERY: 'โครงการและบริการ',
  MARKETING: 'การตลาด',
} as const;

export type RunNumberArea = keyof typeof RUN_NUMBER_AREAS;

export interface RunNumberGroup {
  /** ค่าเดียวกับ `sourceType` ของไฟล์ในกลุ่มนี้. */
  readonly code: string;
  readonly label: string;
  readonly area: RunNumberArea;
  readonly entries: readonly RunNumberEntry[];
}

function file(group: string, name: string): RunNumberEntry {
  return { docType: FILE_DOC_TYPE, scopeKey: group, label: `ไฟล์ของ${name}` };
}

function number(docType: RunNumberDocType, label: string): RunNumberEntry {
  return { docType, scopeKey: '*', label };
}

/**
 * ทุกกลุ่มที่ใช้เลขรัน — ที่เดียวที่เก็บรายชื่อและชื่อไทย.
 * หน้าตั้งค่าอ่านผ่าน `GET admin/run-numbers/catalog` ห้ามเขียนรายชื่อซ้ำที่อื่น.
 * วิธีเพิ่มกลุ่ม: docs/architecture/run-number.md
 */
export const RUN_NUMBER_GROUPS: readonly RunNumberGroup[] = [
  {
    code: 'REQUEST',
    label: 'คำขอ',
    area: 'GENERAL',
    entries: [
      { ...number('REQUEST', 'เลขคำขอ'), perRequestType: true },
      file('REQUEST', 'คำขอ'),
    ],
  },
  {
    code: 'DISBURSEMENT',
    label: 'การเบิก',
    area: 'GENERAL',
    entries: [
      number('ADVANCE', 'เงินทดรองจ่าย '),
      number('PETTY_CASH', 'เงินสดย่อย '),
      number('PETTY_REPLENISH', 'เติมวงเงินสดย่อย'),
      file('DISBURSEMENT', 'การเบิก'),
    ],
  },
  {
    code: 'CUSTOMER',
    label: 'ลูกค้า',
    area: 'SALES',
    entries: [number('CUSTOMER', 'เลขลูกค้า')],
  },
  {
    code: 'LEAD',
    label: 'Lead',
    area: 'SALES',
    entries: [number('LEAD', 'เลข Lead'), file('LEAD', ' Lead')],
  },
  {
    code: 'OPPORTUNITY',
    label: 'โอกาสการขาย',
    area: 'SALES',
    entries: [
      number('OPPORTUNITY', 'เลขโอกาสการขาย'),
      number('SALES_HANDOVER', 'ส่งมอบงานขาย'),
      file('OPPORTUNITY', 'โอกาสการขาย'),
    ],
  },
  {
    code: 'QUOTATION',
    label: 'ใบเสนอราคา',
    area: 'SALES',
    entries: [number('QUOTATION', 'เลขใบเสนอราคา')],
  },
  {
    code: 'SALE_ORDER',
    label: 'ใบสั่งขาย',
    area: 'SALES',
    entries: [number('SALE_ORDER', 'เลขใบสั่งขาย')],
  },
  {
    code: 'CONTRACT',
    label: 'สัญญา',
    area: 'CONTRACT',
    entries: [number('CONTRACT', 'เลขสัญญา'), file('CONTRACT', 'สัญญา')],
  },
  {
    code: 'SOLUTION',
    label: 'Solution',
    area: 'CONTRACT',
    entries: [
      number('SOLUTION', 'เลข Solution'),
      file('SOLUTION', ' Solution'),
    ],
  },
  {
    code: 'PARTNER',
    label: 'คู่ค้า',
    area: 'CONTRACT',
    entries: [number('PARTNER', 'เลขคู่ค้า'), file('PARTNER', 'คู่ค้า')],
  },
  {
    code: 'PROJECT',
    label: 'โครงการ',
    area: 'DELIVERY',
    entries: [
      number('PROJECT', 'เลขโครงการ'),
      number('ACCEPTANCE_CERTIFICATE', 'ใบรับรองตรวจรับ'),
      number('INSTALLMENT_INVOICE', 'วางบิลงวดสัญญา'),
      number('SERVICE_HANDOVER', 'ส่งมอบให้ทีมบริการ'),
      file('PROJECT', 'โครงการและงานส่งมอบ'),
    ],
  },
  {
    code: 'KB_ARTICLE',
    label: 'คลังความรู้',
    area: 'DELIVERY',
    entries: [number('KB_ARTICLE', 'เลขบทความ'), file('KB_ARTICLE', 'บทความ')],
  },
  {
    code: 'BRAND_ASSET',
    label: 'Brand',
    area: 'MARKETING',
    entries: [
      number('BRAND_ASSET', 'เลข Brand'),
      file('BRAND_ASSET', ' Brand'),
    ],
  },
  {
    code: 'CONTENT',
    label: 'Content',
    area: 'MARKETING',
    entries: [number('CONTENT', 'เลข Content'), file('CONTENT', ' Content')],
  },
  {
    code: 'CAMPAIGN',
    label: 'แคมเปญ',
    area: 'MARKETING',
    entries: [number('CAMPAIGN', 'เลขแคมเปญ'), file('CAMPAIGN', 'แคมเปญ')],
  },
  {
    code: 'HR',
    label: 'งานบุคคล',
    area: 'GENERAL',
    entries: [number('LEAVE', 'ใบลา'), number('TIMESHEET', 'Timesheet')],
  },
  {
    code: 'COMPANY_DOCUMENT',
    label: 'เอกสารบริษัท',
    area: 'GENERAL',
    entries: [
      number('COMPANY_DOCUMENT', 'เลขเอกสารบริษัท'),
      file('COMPANY_DOCUMENT', 'เอกสารบริษัท'),
    ],
  },
  {
    code: 'CARE_CONVERSATION',
    label: 'CARE',
    area: 'DELIVERY',
    entries: [
      number('CARE_CONVERSATION', 'เลขแชต CARE'),
      file('CARE_CONVERSATION', 'แชต CARE'),
    ],
  },
  {
    code: 'CALL_LOG',
    label: 'Call log',
    area: 'DELIVERY',
    entries: [
      number('CALL_LOG', 'เลข Call log'),
      file('CALL_LOG', ' Call log'),
    ],
  },
  {
    code: 'TICKET',
    label: 'Ticket',
    area: 'DELIVERY',
    entries: [number('TICKET', 'เลข Ticket'), file('TICKET', ' Ticket')],
  },
  {
    code: 'SERVICE',
    label: 'งานบริการ',
    area: 'DELIVERY',
    entries: [
      number('SERVICE_PROBLEM', 'เลขปัญหางานบริการ'),
      number('SERVICE_REPORT', 'เลขรายงานบริการ'),
      number('SERVICE_BILLING', 'วางบิลงานบริการ'),
      number('SERVICE_CLAIM', 'ใบเคลมคู่ค้า'),
    ],
  },
];

/** แถวของไฟล์ในกลุ่มนี้ — `undefined` เมื่อกลุ่มนี้ไม่มีไฟล์. */
export function fileEntryOf(group: string): RunNumberEntry | undefined {
  return RUN_NUMBER_GROUPS.flatMap((item) => item.entries).find(
    (entry) => entry.docType === FILE_DOC_TYPE && entry.scopeKey === group,
  );
}
