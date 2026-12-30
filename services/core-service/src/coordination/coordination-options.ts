/** ชุดตัวเลือกใน `coordination_options.kind`. */
export const OPTION_KINDS = [
  'call_log_type',
  'channel',
  'sub_status',
  'cause',
  'solution_type',
  'priority',
  'work_log_type',
] as const;
export type OptionKind = (typeof OPTION_KINDS)[number];

export const REQUEST_TYPES = [
  'Service',
  'Incident',
  'Preventive Maintenance',
  'Internal Job',
] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

/** สถานะของ Ticket ที่มีสถานะย่อยได้. */
export const SUB_STATUS_OF = [
  'in_progress',
  'on_hold',
  'finished',
  'completed',
  'cancelled',
] as const;

/**
 * สถานะย่อยที่ระบบเลือกให้เอง (รหัสจากค่าตั้งต้น): เริ่มทำงานซ่อม และตีกลับให้แก้.
 * ผู้ดูแลปิดใช้แล้วเว้นว่าง.
 */
export const START_SUB_STATUS = 'TKT-SS-0001';
export const RECHECK_SUB_STATUS = 'TKT-SS-0004';

/** "Other (Specific if any)" ในค่าตั้งต้น เลือกแล้วต้องบอกว่าทำอะไร. */
export const OTHER_WORK_LOG = 'TKT-WL-0001';

/** `24` = นับทุกชั่วโมง · `8` = เวลาทำการ (หนึ่งวันทำการ = 8 ชั่วโมง). */
export const COVERAGES = ['24', '8'] as const;
export type Coverage = (typeof COVERAGES)[number];

/** ชั้นที่เลือกได้ในฟอร์ม — ชั้น 1 หมวด, ชั้น 2 กลุ่ม. */
export const PRODUCT_LEVEL = 3;

/** ชุดที่ฟอร์มบังคับกรอก ปิดใช้ค่าสุดท้ายไม่ได้ (รวม Job Type ที่อยู่คนละตาราง). */
export const REQUIRED_KINDS: readonly OptionKind[] = [
  'call_log_type',
  'priority',
];
