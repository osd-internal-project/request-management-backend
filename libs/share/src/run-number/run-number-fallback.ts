import {
  FILE_DOC_TYPE,
  type RunNumberDocType,
  type RunNumberFallbackDocType,
  type RunNumberFormat,
} from './run-number.types';

/**
 * รูปแบบสำรองเมื่อบริษัทยังไม่มีแถวของชนิดเอกสารนั้น.
 * ถ้าถูกใช้จริง แปลว่ามีบริษัทที่ migration seed ตกหล่น — ค่าเดียวกับที่ migration เติมให้บริษัทเดิม
 * และที่ `22a-run-number-settings.sql` ใส่ให้ OSD บน prod (`libs/prisma/osd-run-number-sql.ts`).
 */
export const RUN_NUMBER_FALLBACK: Readonly<
  Record<RunNumberFallbackDocType, RunNumberFormat>
> = {
  REQUEST: {
    pattern: 'REQ-{COMPANY_PREFIX}-{TYPE}-{YYMM}{SEQ}',
    seqPadding: 4,
    startNumber: 1,
    resetPeriod: 'monthly',
  },
  CUSTOMER: {
    pattern: 'CUS-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  LEAD: {
    pattern: 'LEAD-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  OPPORTUNITY: {
    pattern: 'OPP-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SALE_ORDER: {
    pattern: 'SO-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  QUOTATION: {
    pattern: 'QT-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  PROJECT: {
    pattern: 'PRJ-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  ADVANCE: {
    pattern: 'ADV-{COMPANY_PREFIX}-{YYYY}-{SEQ}',
    seqPadding: 5,
    startNumber: 1,
    resetPeriod: 'yearly',
  },
  PETTY_CASH: {
    pattern: 'PC-{COMPANY_PREFIX}-{YYYY}-{SEQ}',
    seqPadding: 5,
    startNumber: 1,
    resetPeriod: 'yearly',
  },
  PETTY_REPLENISH: {
    pattern: 'PCR-{COMPANY_PREFIX}-{YYYY}-{SEQ}',
    seqPadding: 5,
    startNumber: 1,
    resetPeriod: 'yearly',
  },
  KB_ARTICLE: {
    pattern: 'KB-{SEQ}',
    seqPadding: 5,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SERVICE_PROBLEM: {
    pattern: 'PRB-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SERVICE_REPORT: {
    pattern: 'SVR-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  CONTRACT: {
    pattern: 'CTR-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  PARTNER: {
    pattern: 'PTN-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  CAMPAIGN: {
    pattern: 'CMP-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SOLUTION: {
    pattern: 'SOL-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  BRAND_ASSET: {
    pattern: 'BRD-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  CONTENT: {
    pattern: 'CNT-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  COMPANY_DOCUMENT: {
    pattern: 'DOC-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  CARE_CONVERSATION: {
    pattern: 'CARE-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  ACCEPTANCE_CERTIFICATE: {
    pattern: 'AC-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  INSTALLMENT_INVOICE: {
    pattern: 'INS-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SERVICE_BILLING: {
    pattern: 'SVB-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SERVICE_CLAIM: {
    pattern: 'CLM-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SALES_HANDOVER: {
    pattern: 'SHO-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  SERVICE_HANDOVER: {
    pattern: 'SVH-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  LEAVE: {
    pattern: 'LV-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  TIMESHEET: {
    pattern: 'TS-{COMPANY_PREFIX}-{SEQ}',
    seqPadding: 6,
    startNumber: 1,
    resetPeriod: 'none',
  },
  CALL_LOG: {
    pattern: 'CL-{COMPANY_PREFIX}-{YYMM}{SEQ}',
    seqPadding: 4,
    startNumber: 1,
    resetPeriod: 'monthly',
  },
  TICKET: {
    pattern: 'TK-{COMPANY_PREFIX}-{YYMM}{SEQ}',
    seqPadding: 4,
    startNumber: 1,
    resetPeriod: 'monthly',
  },
};

/** รูปแบบสำรองของชนิดนี้ — `null` เฉพาะ `FILE` ซึ่งผู้ใช้ต้องตั้งเอง. */
export function fallbackFormatOf(
  docType: RunNumberDocType,
): RunNumberFormat | null {
  return docType === FILE_DOC_TYPE ? null : RUN_NUMBER_FALLBACK[docType];
}

/** คำนำหน้าของเลข default เมื่อ run-number-service ล่ม เช่น `REQ`, `FILE-LEAD`. */
export function outagePrefixOf(
  docType: RunNumberDocType,
  scopeKey: string,
): string {
  return docType === FILE_DOC_TYPE
    ? `${FILE_DOC_TYPE}-${scopeKey}`
    : RUN_NUMBER_FALLBACK[docType].pattern.split('-')[0];
}
