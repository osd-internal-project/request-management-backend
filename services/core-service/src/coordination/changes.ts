export interface Change {
  field: string;
  from?: string | null;
  to?: string | null;
}

/**
 * บอกแค่ว่าแก้ ไม่เก็บค่า: รายละเอียดและผลลัพธ์ยาวเกินไทม์ไลน์ ส่วนสัญญาและ
 * อุปกรณ์มีสิทธิ์ของตัวเองที่ผู้อ่านไทม์ไลน์อาจไม่มี.
 */
const VALUE_HIDDEN: readonly string[] = [
  'detail',
  'result',
  'contract',
  'asset',
];

/** เทียบค่าที่คนอ่านของทุกช่องก่อนและหลังแก้ ใช้ทั้ง Call log และ Ticket. */
export function changesBetween<Facts extends object>(
  before: Facts,
  after: Facts,
): Change[] {
  return Object.entries(before as Record<string, string | null>).flatMap(
    ([field, value]) => {
      const from = value || null;
      const to = (after as Record<string, string | null>)[field] || null;
      if (from === to) return [];
      return [VALUE_HIDDEN.includes(field) ? { field } : { field, from, to }];
    },
  );
}
