import type { RunNumberDocType, RunNumberFormat } from './run-number.types';

/**
 * รูปแบบสำรองเมื่อบริษัทยังไม่มีแถวของชนิดเอกสารนั้น.
 * ถ้าถูกใช้จริง แปลว่ามีบริษัทที่ migration seed ตกหล่น — ค่าเดียวกับที่ migration เติมให้บริษัทเดิม
 * และที่ `22a-run-number-settings.sql` ใส่ให้ OSD บน prod (`libs/prisma/osd-run-number-sql.ts`).
 */
export const RUN_NUMBER_FALLBACK: Readonly<Record<RunNumberDocType, RunNumberFormat>> = {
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
};
