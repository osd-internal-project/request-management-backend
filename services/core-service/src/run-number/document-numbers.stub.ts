import {
  outagePrefixOf,
  type RunNumberDocType,
} from '@request-management/share';
import type { DocumentNumbersService } from './document-numbers.service';

/** สำหรับ test ของ service ที่สร้างเอกสาร: `LV-k3f9a2-1`, … ไม่ซ้ำข้ามรอบของ db spec. */
export function documentNumbersStub(): DocumentNumbersService {
  const run = Math.random().toString(36).slice(2, 8);
  let issued = 0;
  return {
    next: (docType: RunNumberDocType) =>
      Promise.resolve(
        `${outagePrefixOf(docType, '*')}-${run}-${(issued += 1)}`,
      ),
  } as never;
}
