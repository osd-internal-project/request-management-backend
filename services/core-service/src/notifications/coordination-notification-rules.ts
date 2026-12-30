import type { RuleDefinition, RuleParamDefinition } from './notification-rules';

/** กติกาของ Call log และ Ticket (docs/features/customer-coordination.md). */
export const FOLLOW_UP_RULE = 'calllog.follow_up';

/** เตือนตามเวลา 9 ข้อ. */
export const TICKET_REMINDER_RULES = [
  'ticket.unaccepted',
  'ticket.time_first',
  'ticket.time_second',
  'ticket.time_third',
  'ticket.on_hold',
  'ticket.due',
  'ticket.overdue',
  'ticket.overdue_head',
  'ticket.uncompleted',
] as const;
export type TicketReminderRule = (typeof TICKET_REMINDER_RULES)[number];

/** สิ่งที่เกิดกับ Ticket แล้วมีคนต้องรู้. */
export const TICKET_NOTICES = [
  'created',
  'received',
  'held',
  'resumed',
  'finished',
  'reopened',
  'completed',
  'cancelled',
  'assigned',
  'commented',
  'work_logged',
  'returned',
  'resubmitted',
] as const;
export type TicketNotice = (typeof TICKET_NOTICES)[number];
export const ticketNoticeRule = (notice: TicketNotice) => `ticket.${notice}`;

/** ข้อความของการเตือนตามเวลา. */
export type TicketReminderEvent =
  'unaccepted' | 'time_used' | 'on_hold' | 'due' | 'overdue' | 'uncompleted';
export const ticketEventType = (event: TicketNotice | TicketReminderEvent) =>
  `coordination.ticket.${event}`;

const HEADS = 'สำเนาหัวหน้าของผู้รับและหัวหน้าของผู้เปิด';

const minutes = (key: string, label: string): RuleParamDefinition => ({
  key,
  label,
  kind: 'minutes',
  min: 1,
  max: 1440,
});
const hours = (key: string, label: string): RuleParamDefinition => ({
  key,
  label,
  kind: 'hours',
  min: 1,
  max: 80,
});
const days = (key: string, label: string): RuleParamDefinition => ({
  key,
  label,
  kind: 'days',
  min: 1,
  max: 30,
});

const base = { module: 'coordination' } as const;

function timeUsed(
  code: TicketReminderRule,
  percent: number,
  to: string,
  copy: string,
): RuleDefinition {
  return {
    ...base,
    code,
    label: `Ticket ใช้เวลาไปมากแล้ว (ถึง${to})`,
    description:
      'เตือนครั้งเดียวเมื่อใช้เวลาของ Ticket ไปถึงร้อยละที่กำหนด งานที่ไม่ได้ตั้งเวลาไว้ไม่เตือน',
    recipients: `${to} · สำเนา${copy}`,
    eventTypes: [ticketEventType('time_used')],
    params: [
      {
        key: 'percent',
        label: 'เตือนเมื่อใช้เวลาไปแล้ว',
        kind: 'percent',
        min: 1,
        max: 99,
      },
    ],
    defaults: { percent },
  };
}

function overdue(
  code: TicketReminderRule,
  after: number,
  to: string,
  copy: string,
): RuleDefinition {
  return {
    ...base,
    code,
    label: `Ticket เกินกำหนด (ถึง${to})`,
    description:
      'เตือนเมื่อเกินกำหนดแล้วยังไม่ทำเสร็จ แล้วเตือนซ้ำเฉพาะในเวลาทำการจนกว่าจะทำเสร็จ',
    recipients: `${to} · สำเนา${copy}`,
    eventTypes: [ticketEventType('overdue')],
    params: [
      minutes('after_minutes', 'เตือนครั้งแรกเมื่อเกินแล้ว'),
      minutes('repeat_minutes', 'เตือนซ้ำทุก'),
    ],
    defaults: { after_minutes: after, repeat_minutes: 60 },
  };
}

function notice(
  event: TicketNotice,
  label: string,
  recipients: string,
  description = 'แจ้งทันทีเมื่อเกิดขึ้น คนที่กดเองไม่ได้รับ',
): RuleDefinition {
  return {
    ...base,
    code: ticketNoticeRule(event),
    label,
    description,
    recipients,
    eventTypes: [ticketEventType(event)],
    params: [],
    defaults: {},
  };
}

export const COORDINATION_RULES: readonly RuleDefinition[] = [
  {
    ...base,
    code: FOLLOW_UP_RULE,
    label: 'ใกล้ถึงวันติดตาม Call log',
    description:
      'เตือนก่อนถึงวันติดตามที่ตั้งไว้ ครั้งเดียวต่อวันที่ตั้ง รวมใบที่ปิดแล้ว เลื่อนวันแล้วเตือนใหม่',
    recipients: 'ผู้บันทึก Call log',
    eventTypes: ['coordination.call_log.follow_up'],
    params: [minutes('before_minutes', 'เตือนล่วงหน้า')],
    defaults: { before_minutes: 15 },
  },
  {
    ...base,
    code: 'ticket.unaccepted',
    label: 'Ticket ยังไม่มีคนรับ',
    description:
      'เตือนครั้งเดียวเมื่อเลยเวลานัดแล้วยังไม่กดรับงาน ไม่มีวันนัดนับจากตอนที่ส่งมา',
    recipients: 'ผู้รับ หรือทุกคนในทีม · สำเนาหัวหน้าของผู้รับ',
    eventTypes: [ticketEventType('unaccepted')],
    params: [minutes('after_minutes', 'เตือนเมื่อรอเกิน')],
    defaults: { after_minutes: 15 },
  },
  timeUsed('ticket.time_first', 50, 'ผู้รับ', 'หัวหน้าของผู้รับ'),
  timeUsed('ticket.time_second', 75, 'หัวหน้าของผู้รับ', 'หัวหน้าระดับถัดไป'),
  timeUsed('ticket.time_third', 87, 'ผู้รับ', 'ผู้เปิด'),
  {
    ...base,
    code: 'ticket.on_hold',
    label: 'Ticket พักค้างไว้',
    description: 'เตือนเมื่อพักงานนานเกินกำหนด และซ้ำจนกว่าจะกลับมาทำ',
    recipients: 'ผู้รับ · สำเนาผู้เปิด',
    eventTypes: [ticketEventType('on_hold')],
    params: [
      hours('after_hours', 'เตือนเมื่อพักเกิน (ชั่วโมงทำการ)'),
      hours('repeat_hours', 'เตือนซ้ำทุก (ชั่วโมงทำการ)'),
    ],
    defaults: { after_hours: 4, repeat_hours: 4 },
  },
  {
    ...base,
    code: 'ticket.due',
    label: 'Ticket ครบกำหนด',
    description: 'เตือนครั้งเดียวเมื่อครบเวลาแล้วยังไม่ทำเสร็จ',
    recipients: 'หัวหน้าของผู้รับ · สำเนาหัวหน้าระดับถัดไป',
    eventTypes: [ticketEventType('due')],
    params: [],
    defaults: {},
  },
  overdue('ticket.overdue', 10, 'ผู้รับ', 'หัวหน้าของผู้รับ'),
  overdue('ticket.overdue_head', 20, 'หัวหน้าของผู้รับ', 'หัวหน้าระดับถัดไป'),
  {
    ...base,
    code: 'ticket.uncompleted',
    label: 'Ticket ทำเสร็จแล้วแต่ยังไม่ปิด',
    description:
      'เตือนผู้เปิดให้ตรวจผลและปิดงาน และซ้ำจนกว่าจะปิดหรือตีกลับ ไม่มีผลกับทันหรือเกินกำหนดของผู้รับ',
    recipients: 'ผู้เปิด · สำเนาหัวหน้าของผู้เปิด',
    eventTypes: [ticketEventType('uncompleted')],
    params: [
      days('after_days', 'เตือนเมื่อเสร็จแล้วเกิน (วันทำการ)'),
      days('repeat_days', 'เตือนซ้ำทุก (วันทำการ)'),
    ],
    defaults: { after_days: 1, repeat_days: 1 },
  },
  notice('created', 'Ticket ใหม่', 'ผู้รับ หรือทุกคนในทีม'),
  notice('received', 'Ticket มีคนรับงาน', `ผู้เปิด · ${HEADS}`),
  notice('held', 'Ticket พักงาน', `ผู้รับและผู้เปิด · ${HEADS}`),
  notice('resumed', 'Ticket กลับมาทำ', `ผู้เปิด · ${HEADS}`),
  notice('finished', 'Ticket ทำเสร็จ', `ผู้เปิด · ${HEADS}`),
  notice('reopened', 'Ticket ตีกลับให้แก้', `ผู้รับ · ${HEADS}`),
  notice('completed', 'Ticket ปิดสมบูรณ์', `ผู้เปิด · ${HEADS}`),
  notice('cancelled', 'Ticket ยกเลิก', `ผู้เปิดและผู้รับ · ${HEADS}`),
  notice('assigned', 'Ticket เปลี่ยนผู้รับ', 'ผู้รับใหม่ หรือทุกคนในทีมใหม่'),
  notice('commented', 'Ticket มีความเห็น', `ผู้รับและผู้เปิด · ${HEADS}`),
  notice('work_logged', 'Ticket มี Work Log', 'ผู้รับและผู้เปิด'),
  notice('returned', 'Ticket ส่งกลับผู้เปิด', 'ผู้เปิด'),
  notice(
    'resubmitted',
    'Ticket แก้แล้วส่งใหม่',
    'ผู้รับ หรือทุกคนในทีมถ้ายังไม่มีคนรับ',
  ),
];
