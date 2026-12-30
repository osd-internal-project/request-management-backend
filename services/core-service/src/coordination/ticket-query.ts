import type { Prisma } from '@prisma/client';
import { contactMatches, dayRange, ofCustomer, phoneDigits } from './filters';
import type { Segment } from './segments';
import {
  CLOSED_STATUSES,
  TICKET_STATUSES,
  type TicketStatus,
} from './ticket-rules';
import type { ListTicketsQueryDto } from './tickets.dto';

const statusWhere = (
  status: TicketStatus | 'pending',
): Prisma.TicketWhereInput => ({
  status: status === 'pending' ? { notIn: [...CLOSED_STATUSES] } : status,
});

function matching(q: string): Prisma.TicketWhereInput {
  const text = { contains: q, mode: 'insensitive' as const };
  return { OR: [{ ticketNo: text }, { subject: text }, ...contactMatches(q)] };
}

/** ผู้แจ้งว่างทั้งสามช่องคือคนเดียวกับผู้ติดต่อ. */
function requestedBy(q: string): Prisma.TicketWhereInput {
  const text = { contains: q, mode: 'insensitive' as const };
  const phone = { contains: phoneDigits(q) ?? q };
  return {
    OR: [
      { callerName: text },
      { callerEmail: text },
      { callerPhone: phone },
      {
        callerName: null,
        callerEmail: null,
        callerPhone: null,
        OR: [
          { contactName: text },
          { contactEmail: text },
          { contactPhone: phone },
        ],
      },
    ],
  };
}

function assignedTo(value: string): Prisma.TicketWhereInput {
  const [kind, id] = value.split(':');
  if (kind === 'user') return { assigneeUserId: id };
  if (kind === 'team') return { assigneeOrgUnitId: id };
  return { assigneeUserId: null };
}

/** ตัวกรองของรายการ ใช้ชุดเดียวกับจำนวนบนแท็บและไฟล์ส่งออก. ไม่รวมสิทธิ์ แท็บ และกำหนดเวลา. */
export function ticketFilters(
  query: ListTicketsQueryDto,
): Prisma.TicketWhereInput {
  const q = query.q?.trim();
  const opened = dayRange(query.from, query.to);
  return {
    AND: [
      ...(q ? [matching(q)] : []),
      ...(query.requester ? [requestedBy(query.requester)] : []),
      ...(query.status?.length ? [{ OR: query.status.map(statusWhere) }] : []),
      ...(query.assignee?.length
        ? [{ OR: query.assignee.map(assignedTo) }]
        : []),
      ...(query.request_type ? [{ requestType: query.request_type }] : []),
      ...(query.priority_id ? [{ priorityId: query.priority_id }] : []),
      ...(query.customer_id
        ? [ofCustomer(query.customer_id, query.branches === 'true')]
        : []),
      ...(opened ? [{ createdAt: opened }] : []),
    ],
  };
}

type TicketSegment = Segment<
  Prisma.TicketWhereInput,
  Prisma.TicketOrderByWithRelationInput
>;

export function ticketSegments(sort: string | undefined): TicketSegment[] {
  const direction = sort?.startsWith('-') ? 'desc' : 'asc';
  const last: Prisma.TicketOrderByWithRelationInput[] = [
    { createdAt: 'desc' },
    { id: 'asc' },
  ];
  const segment = (
    where: Prisma.TicketWhereInput,
    ...first: Prisma.TicketOrderByWithRelationInput[]
  ): TicketSegment => ({ where, orderBy: [...first, ...last] });

  switch (sort?.replace(/^-/, '')) {
    case 'no':
      return [segment({}, { ticketNo: direction })];
    case 'job':
      return [segment({}, { jobType: { name: direction } })];
    case 'created_at':
      return [segment({}, { createdAt: direction })];
    case 'customer':
      return [
        segment(
          { customerId: { not: null } },
          { customer: { nameTh: direction } },
        ),
        segment(
          { customerId: null },
          { unlistedCustomerName: { sort: direction, nulls: 'last' } },
        ),
      ];
    case 'assignee':
      return [
        segment(
          { assigneeUserId: { not: null } },
          { assignee: { displayName: direction } },
        ),
        segment(
          { assigneeUserId: null },
          { assigneeUnit: { name: direction } },
        ),
      ];
    case 'status': {
      const inOrder = TICKET_STATUSES.map((status) => segment({ status }));
      return direction === 'asc' ? inOrder : inOrder.reverse();
    }
    default: {
      // กำหนดเวลา: เดินอยู่ → ไม่ได้ตั้งเวลา → พัก → เสร็จแล้ว → ยกเลิก
      const working = { status: { in: ['new', 'in_progress'] } };
      const byDue = { slaClock: { dueAt: direction } } as const;
      const parts = [
        segment({ ...working, slaClock: { isNot: null } }, byDue),
        segment({ ...working, slaClock: { is: null } }),
        segment({ status: { in: ['on_hold', 'returned'] } }, byDue),
        segment({ status: { in: ['finished', 'completed'] } }),
        segment({ status: 'cancelled' }),
      ];
      return direction === 'asc' ? parts : parts.reverse();
    }
  }
}
