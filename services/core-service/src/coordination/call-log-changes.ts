/** ค่าที่คนอ่าน ของทุกช่องที่แก้ได้ ณ ขณะหนึ่ง. */
export interface CallLogFacts {
  customer: string | null;
  contact: string | null;
  caller: string | null;
  location: string | null;
  distance: string | null;
  asset: string | null;
  contract: string | null;
  channel: string | null;
  contacted_at: string | null;
  appointment_at: string | null;
  subject: string | null;
  type: string | null;
  work_type: string | null;
  result: string | null;
  detail: string | null;
}

export interface CallLogChange {
  field: keyof CallLogFacts;
  from?: string | null;
  to?: string | null;
}

/**
 * บอกแค่ว่าแก้ ไม่เก็บค่า: รายละเอียดและผลลัพธ์ยาวเกินไทม์ไลน์ ส่วนเลขสัญญาบางฉบับ
 * เป็นความลับที่ผู้อ่านไทม์ไลน์อาจไม่มีสิทธิ์เห็น.
 */
const VALUE_HIDDEN: readonly (keyof CallLogFacts)[] = [
  'detail',
  'result',
  'contract',
];

export function changesBetween(
  before: CallLogFacts,
  after: CallLogFacts,
): CallLogChange[] {
  return (Object.keys(before) as (keyof CallLogFacts)[])
    .filter((field) => (before[field] || null) !== (after[field] || null))
    .map((field) =>
      VALUE_HIDDEN.includes(field)
        ? { field }
        : { field, from: before[field] || null, to: after[field] || null },
    );
}
