import type { Permission } from '@request-management/share';

export const TICKET_STATUSES = [
  'new',
  'returned',
  'in_progress',
  'on_hold',
  'finished',
  'completed',
  'cancelled',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** จบแล้ว: แก้ ใส่ความเห็น และแนบไฟล์ไม่ได้. */
export const CLOSED_STATUSES: readonly TicketStatus[] = [
  'completed',
  'cancelled',
];

/**
 * - `opener` ผู้เปิด
 * - `assignee` ผู้รับ
 * - `queue` คนในทีมหรือหัวหน้า ตอนที่ส่งให้ทีมและยังไม่มีใครรับ
 * - `head` หัวหน้าของทีมบนใบ หรือหัวหน้าของผู้รับ
 * - `closer` ผู้มี `ticket.close`
 */
type Role = 'opener' | 'assignee' | 'queue' | 'head' | 'closer';

interface Rule {
  /** จากสถานะไหน ใครทำได้. */
  readonly from: Partial<Record<TicketStatus, readonly Role[]>>;
  /** ไม่มี = ไม่เปลี่ยนสถานะ. */
  readonly to?: TicketStatus;
}

const everyone = (
  statuses: readonly TicketStatus[],
  ...roles: Role[]
): Rule['from'] =>
  Object.fromEntries(statuses.map((status) => [status, roles]));

/** ตารางที่ผู้ใช้อนุมัติ — docs/features/customer-coordination.md. */
const RULES = {
  receive: { from: everyone(['new'], 'assignee', 'queue'), to: 'in_progress' },
  hold: { from: everyone(['in_progress'], 'assignee', 'head'), to: 'on_hold' },
  resume: {
    from: everyone(['on_hold'], 'assignee', 'head'),
    to: 'in_progress',
  },
  finish: { from: everyone(['in_progress'], 'assignee'), to: 'finished' },
  complete: {
    from: everyone(['finished'], 'opener', 'closer'),
    to: 'completed',
  },
  reopen: {
    from: everyone(['finished'], 'opener', 'closer'),
    to: 'in_progress',
  },
  assign: {
    from: everyone(
      ['new', 'in_progress', 'on_hold'],
      'opener',
      'assignee',
      'head',
    ),
    to: 'new',
  },
  return: {
    from: everyone(['new', 'in_progress'], 'assignee', 'queue', 'head'),
    to: 'returned',
  },
  resubmit: { from: everyone(['returned'], 'opener'), to: 'new' },
  cancel: {
    from: {
      ...everyone(['new', 'in_progress', 'on_hold'], 'opener', 'head'),
      returned: ['opener'],
    },
    to: 'cancelled',
  },
  /** แก้ส่วน "งาน". */
  edit: {
    from: everyone(['new', 'returned', 'in_progress', 'on_hold'], 'opener'),
  },
  /** แนบไฟล์ของส่วน "งาน". */
  attach: {
    from: everyone(
      ['new', 'returned', 'in_progress', 'on_hold', 'finished'],
      'opener',
    ),
  },
  /** ลงส่วน "ผลการทำงาน" ไฟล์ยืนยันผล และ Work Log. */
  report: { from: everyone(['in_progress', 'on_hold'], 'assignee') },
} satisfies Record<string, Rule>;

export type TicketAction = keyof typeof RULES;
export const TICKET_ACTIONS = Object.keys(RULES) as TicketAction[];

export interface TicketFacts {
  readonly status: TicketStatus;
  readonly createdBy: string;
  readonly assigneeUserId: string | null;
  readonly assigneeOrgUnitId: string | null;
  /** หน่วยปัจจุบันของผู้รับ — สมาชิกเพิ่มมีหัวหน้าคนละคนกับทีมบนใบ. */
  readonly assigneeUnitId: string | null;
}

export interface TicketActor {
  readonly userId: string;
  readonly permissions: readonly Permission[];
  readonly ledUnitIds: readonly string[];
  /** ทีมที่อยู่ในคิว ทั้งสมาชิกประจำและสมาชิกเพิ่ม. */
  readonly teamIds: readonly string[];
}

function rolesOf(ticket: TicketFacts, actor: TicketActor): Set<Role> {
  const may = (permission: Permission) =>
    actor.permissions.includes(permission);
  const leads = (unit: string | null) =>
    unit !== null && actor.ledUnitIds.includes(unit);
  const roles = new Set<Role>();
  if (ticket.createdBy === actor.userId && may('ticket.create'))
    roles.add('opener');
  if (may('ticket.close')) roles.add('closer');
  if (!may('ticket.work')) return roles;

  if (ticket.assigneeUserId === actor.userId) roles.add('assignee');
  const head =
    leads(ticket.assigneeOrgUnitId) ||
    (ticket.assigneeUserId !== null && leads(ticket.assigneeUnitId));
  if (head) roles.add('head');
  const inTeam =
    ticket.assigneeOrgUnitId !== null &&
    actor.teamIds.includes(ticket.assigneeOrgUnitId);
  if (ticket.assigneeUserId === null && (head || inTeam)) roles.add('queue');
  return roles;
}

/** ทุกอย่างที่คนนี้ทำกับใบนี้ได้ตอนนี้ — ปุ่มบนหน้าจอและการตรวจของ API ใช้ชุดเดียวกัน. */
export function actionsFor(
  ticket: TicketFacts,
  actor: TicketActor,
): TicketAction[] {
  const roles = rolesOf(ticket, actor);
  return TICKET_ACTIONS.filter((action) =>
    (RULES[action] as Rule).from[ticket.status]?.some((role) =>
      roles.has(role),
    ),
  );
}

/** ทำจากสถานะนี้ได้ไหม ไม่ว่าใครกด — แยก "สถานะเปลี่ยนไปแล้ว" ออกจาก "ไม่มีสิทธิ์". */
export const allowedFrom = (action: TicketAction, status: TicketStatus) =>
  (RULES[action] as Rule).from[status] !== undefined;

export const nextStatus = (action: TicketAction): TicketStatus | undefined =>
  (RULES[action] as Rule).to;
