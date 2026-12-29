import {
  ticketEventType,
  type TicketNotice,
  type TicketReminderEvent,
} from './coordination-notification-rules';
import type { TemplateDefinition } from './notification-templates';

type Variables = TemplateDefinition['variables'];

const TICKET = {
  ticket_no: { label: 'เลข Ticket', sample: 'TK-OSD-26120001' },
  subject: { label: 'หัวเรื่อง', sample: 'โทรเข้าไม่ได้ทั้งสาขา' },
  customer_name: { label: 'ชื่อลูกค้า', sample: 'บริษัท ลูกค้า จำกัด' },
  opener_name: { label: 'ผู้เปิด', sample: 'สมหญิง รับเรื่อง' },
  assignee_name: { label: 'ผู้รับหรือทีม', sample: 'สมชาย ใจดี' },
  due: {
    label: 'วันครบกำหนด (ถ้ามี)',
    sample: ' · ครบกำหนด 24 ธ.ค. 15:00 น.',
  },
} satisfies Variables;
const ACTOR = { label: 'ผู้ทำรายการ', sample: 'สมชาย ใจดี' };
const NOTE = { label: 'เหตุผลหรือหมายเหตุ (ถ้ามี)', sample: ': รออะไหล่' };
const WAITED = { label: 'เวลาที่ผ่านไป', sample: '1 ชม. 20 นาที' };

/** ข้อความเดียวส่งทั้งผู้เกี่ยวข้องและหัวหน้าที่ได้สำเนา จึงเขียนเป็นเหตุการณ์ ไม่เขียนว่า "คุณ". */
const notice = (
  event: TicketNotice,
  label: string,
  title: string,
  body: string,
): TemplateDefinition => ({
  eventType: ticketEventType(event),
  label,
  title,
  body,
  variables: { ...TICKET, actor_name: ACTOR, note: NOTE },
});

const reminder = (
  event: TicketReminderEvent,
  label: string,
  title: string,
  body: string,
  extra: Variables = {},
): TemplateDefinition => ({
  eventType: ticketEventType(event),
  label,
  title,
  body,
  variables: { ...TICKET, ...extra },
});

export const TICKET_TEMPLATES: readonly TemplateDefinition[] = [
  notice(
    'created',
    'Ticket ใหม่ (ถึงผู้รับหรือคนในทีม)',
    'Ticket ใหม่ {{ticket_no}}',
    '{{subject}} ของ {{customer_name}} · {{actor_name}} ส่งให้ {{assignee_name}}{{due}}',
  ),
  notice(
    'received',
    'Ticket มีคนรับงาน (ถึงผู้เปิดและหัวหน้า)',
    '{{ticket_no}} มีคนรับงานแล้ว',
    '{{actor_name}} รับงาน {{subject}} ของ {{customer_name}}{{due}}',
  ),
  notice(
    'held',
    'Ticket พักงาน (ถึงผู้รับ ผู้เปิด และหัวหน้า)',
    '{{ticket_no}} พักงาน',
    '{{actor_name}} พักงาน {{subject}} ของ {{customer_name}}{{note}}',
  ),
  notice(
    'resumed',
    'Ticket กลับมาทำ (ถึงผู้เปิดและหัวหน้า)',
    '{{ticket_no}} กลับมาทำแล้ว',
    '{{actor_name}} กลับมาทำ {{subject}} ของ {{customer_name}}{{due}}',
  ),
  notice(
    'finished',
    'Ticket ทำเสร็จ (ถึงผู้เปิดและหัวหน้า)',
    '{{ticket_no}} ทำเสร็จแล้ว',
    '{{subject}} ของ {{customer_name}} · รอ {{opener_name}} ตรวจผลและปิดงาน',
  ),
  notice(
    'reopened',
    'Ticket ตีกลับให้แก้ (ถึงผู้รับและหัวหน้า)',
    '{{ticket_no}} ตีกลับให้แก้',
    '{{actor_name}} ตีกลับ {{subject}} ของ {{customer_name}}{{note}}',
  ),
  notice(
    'completed',
    'Ticket ปิดสมบูรณ์ (ถึงผู้เปิดและหัวหน้า)',
    '{{ticket_no}} ปิดสมบูรณ์แล้ว',
    '{{actor_name}} ปิดงาน {{subject}} ของ {{customer_name}}',
  ),
  notice(
    'cancelled',
    'Ticket ยกเลิก (ถึงผู้เปิด ผู้รับ และหัวหน้า)',
    '{{ticket_no}} ถูกยกเลิก',
    '{{actor_name}} ยกเลิก {{subject}} ของ {{customer_name}}{{note}}',
  ),
  notice(
    'assigned',
    'Ticket เปลี่ยนผู้รับ (ถึงผู้รับใหม่)',
    '{{ticket_no}} ส่งต่อให้ {{assignee_name}}',
    '{{actor_name}} ส่งต่อ {{subject}} ของ {{customer_name}}{{note}}{{due}}',
  ),
  notice(
    'commented',
    'Ticket มีความเห็น (ถึงผู้รับ ผู้เปิด และหัวหน้า)',
    '{{ticket_no}} มีความเห็นใหม่',
    '{{actor_name}}{{note}}',
  ),
  notice(
    'work_logged',
    'Ticket มี Work Log (ถึงผู้รับและผู้เปิด)',
    '{{ticket_no}} มี Work Log ใหม่',
    '{{actor_name}}{{note}}',
  ),
  notice(
    'returned',
    'Ticket ส่งกลับผู้เปิด (ถึงผู้เปิด)',
    '{{ticket_no}} ส่งกลับให้แก้ข้อมูล',
    '{{actor_name}} ส่งกลับ {{subject}} ของ {{customer_name}}{{note}}',
  ),
  notice(
    'resubmitted',
    'Ticket แก้แล้วส่งใหม่ (ถึงผู้รับหรือคนในทีม)',
    '{{ticket_no}} แก้ข้อมูลแล้ว ส่งมาใหม่',
    '{{actor_name}} ส่ง {{subject}} ของ {{customer_name}}{{note}}{{due}}',
  ),
  reminder(
    'unaccepted',
    'Ticket ยังไม่มีคนรับ (ถึงผู้รับหรือคนในทีม และหัวหน้า)',
    '{{ticket_no}} ยังไม่มีคนรับ',
    '{{subject}} ของ {{customer_name}} รอ {{assignee_name}} รับงานมา {{waited}} แล้ว',
    { waited: WAITED },
  ),
  reminder(
    'time_used',
    'Ticket ใช้เวลาไปมากแล้ว (ถึงผู้รับ หัวหน้า หรือผู้เปิด)',
    '{{ticket_no}} ใช้เวลาไปแล้ว {{percent}}%',
    '{{subject}} ของ {{customer_name}} · ผู้รับ {{assignee_name}}{{due}}',
    { percent: { label: 'ร้อยละของเวลาที่ใช้ไป', sample: '75' } },
  ),
  reminder(
    'on_hold',
    'Ticket พักค้างไว้ (ถึงผู้รับและผู้เปิด)',
    '{{ticket_no}} พักค้างไว้ {{waited}} (เวลาทำการ)',
    '{{subject}} ของ {{customer_name}} · ผู้รับ {{assignee_name}}',
    { waited: WAITED },
  ),
  reminder(
    'due',
    'Ticket ครบกำหนด (ถึงหัวหน้า)',
    '{{ticket_no}} ครบกำหนดแล้ว ยังไม่เสร็จ',
    '{{subject}} ของ {{customer_name}} · ผู้รับ {{assignee_name}}',
  ),
  reminder(
    'overdue',
    'Ticket เกินกำหนด (ถึงผู้รับและหัวหน้า)',
    '{{ticket_no}} เกินกำหนดมา {{waited}}',
    '{{subject}} ของ {{customer_name}} · ผู้รับ {{assignee_name}}',
    { waited: WAITED },
  ),
  reminder(
    'uncompleted',
    'Ticket ทำเสร็จแล้วแต่ยังไม่ปิด (ถึงผู้เปิดและหัวหน้า)',
    '{{ticket_no}} ทำเสร็จแล้ว ยังไม่ปิดงาน',
    '{{subject}} ของ {{customer_name}} · รอ {{opener_name}} ตรวจผลและปิดงาน',
  ),
];
