/**
 * ใครเห็น Call log และ Ticket ใบไหน — ที่เดียวที่ตัดสิน (SCOPE-02).
 * ทุกกิ่งอยู่ในบริษัทที่ใช้งานอยู่เสมอ (SCOPE-03). ตารางที่ผู้ใช้อนุมัติ:
 * docs/features/customer-coordination.md
 */
import type { Permission } from '../policy/permissions';
import type { AccessWhere } from './access-rules';
import { ownedBranches, type OwnedSubject } from './owned-rules';

export interface CallLogAccessSubject extends OwnedSubject {
  /** `calllog.read.all` — ทุกใบในบริษัท. */
  readonly readsAllCallLogs: boolean;
}

export interface TicketAccessSubject extends OwnedSubject {
  /** ทีมที่อยู่ในคิว: หน่วยของตัวเองกับสายบน และทีมที่เป็นสมาชิกเพิ่ม. */
  readonly teamIds: readonly string[];
  /** คนในหน่วยที่คนนี้เป็นหัวหน้า. */
  readonly ledUserIds: readonly string[];
  /** `ticket.read.all` — ทุกใบในบริษัท. */
  readonly readsAllTickets: boolean;
}

type CoordinationPrincipal = OwnedSubject & {
  readonly memberUnitIds?: readonly string[];
  readonly permissions: readonly Permission[];
};

function ownedSubject(principal: CoordinationPrincipal): OwnedSubject {
  return {
    userId: principal.userId,
    activeCompanyId: principal.activeCompanyId,
    ledUnitIds: principal.ledUnitIds,
    scopedUnitIds: principal.scopedUnitIds,
    levelUnitIds: principal.levelUnitIds ?? [],
    scopedUserIds: principal.scopedUserIds ?? [],
  };
}

export function callLogAccessSubject(
  principal: CoordinationPrincipal,
): CallLogAccessSubject {
  return {
    ...ownedSubject(principal),
    readsAllCallLogs: principal.permissions.includes('calllog.read.all'),
  };
}

/** `extraTeamIds` คือทีมจาก `ticket_team_members` และ `ledUserIds` อ่านจากผัง ทั้งสองอย่างไม่อยู่บน principal. */
export function ticketAccessSubject(
  principal: CoordinationPrincipal,
  extraTeamIds: readonly string[],
  ledUserIds: readonly string[],
): TicketAccessSubject {
  return {
    ...ownedSubject(principal),
    teamIds: [
      ...new Set([...(principal.memberUnitIds ?? []), ...extraTeamIds]),
    ],
    ledUserIds,
    readsAllTickets: principal.permissions.includes('ticket.read.all'),
  };
}

/**
 * เจ้าของ และหัวหน้าของเจ้าของ บวกใบที่ระบบสร้างและยังไม่มีคนรับ
 * (`ownerUserId IS NULL`) ซึ่งทุกคนที่เข้าเมนูได้ต้องเห็นเพื่อหยิบ.
 */
export function visibleCallLogsWhere(
  subject: CallLogAccessSubject,
): AccessWhere {
  const company = { companyId: subject.activeCompanyId };
  if (subject.readsAllCallLogs) return company;

  return {
    ...company,
    OR: [
      ...ownedBranches(subject, {
        users: ['ownerUserId'],
        unit: 'ownerOrgUnitId',
      }),
      { ownerUserId: null },
    ],
  };
}

/**
 * ผู้สร้าง ผู้รับ หัวหน้าของผู้รับหรือของทีม และหัวหน้าของผู้สร้าง (ได้สำเนาแจ้งเตือน
 * จึงต้องเปิดใบได้) บวกคนในทีมตอนที่ยังไม่มีใครรับ.
 *
 * หัวหน้ามีสองกิ่ง: ทีมบนใบ กับหน่วยปัจจุบันของผู้รับ เพราะสมาชิกเพิ่มที่รับงานของ
 * ทีมอื่นมีหัวหน้าคนละคนกับทีมบนใบ.
 */
export function visibleTicketsWhere(subject: TicketAccessSubject): AccessWhere {
  const company = { companyId: subject.activeCompanyId };
  if (subject.readsAllTickets) return company;

  const branches = ownedBranches(subject, {
    users: ['assigneeUserId', 'createdBy'],
    unit: 'assigneeOrgUnitId',
    ownerRelation: 'assignee',
  });
  if (subject.teamIds.length) {
    branches.push({
      assigneeUserId: null,
      assigneeOrgUnitId: { in: subject.teamIds },
    });
  }

  if (subject.ledUserIds.length)
    branches.push({ createdBy: { in: subject.ledUserIds } });

  return { ...company, OR: branches };
}
