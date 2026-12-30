import type { Prisma } from '@prisma/client';
import type { ListCallLogsQueryDto, StatusFilter } from './call-logs.dto';
import { contactMatches, dayRange, ofCustomer } from './filters';
import type { Segment } from './segments';

const STATUS_WHERE: Record<StatusFilter, Prisma.CallLogWhereInput> = {
  pending: {
    OR: [{ status: 'new' }, { status: 'closed', followUpAt: { not: null } }],
  },
  new: { status: 'new' },
  closed: { status: 'closed' },
  cancelled: { status: 'cancelled' },
};

function matching(q: string): Prisma.CallLogWhereInput {
  const text = { contains: q, mode: 'insensitive' as const };
  return {
    OR: [
      { callLogNo: text },
      { subject: text },
      { ticket: { ticketNo: text } },
      ...contactMatches(q),
    ],
  };
}

/** ตัวกรองของรายการ ใช้ชุดเดียวกับจำนวนบนแท็บ. ไม่รวมสิทธิ์และแท็บ. */
export function callLogFilters(
  query: ListCallLogsQueryDto,
): Prisma.CallLogWhereInput {
  const q = query.q?.trim();
  const contacted = dayRange(query.from, query.to);
  return {
    AND: [
      ...(q ? [matching(q)] : []),
      ...(query.status?.length
        ? [{ OR: query.status.map((status) => STATUS_WHERE[status]) }]
        : []),
      ...(query.type_id ? [{ typeId: query.type_id }] : []),
      ...(query.channel_id ? [{ channelId: query.channel_id }] : []),
      ...(query.customer_id
        ? [ofCustomer(query.customer_id, query.branches === 'true')]
        : []),
      ...(contacted ? [{ contactedAt: contacted }] : []),
    ],
  };
}

type CallLogSegment = Segment<
  Prisma.CallLogWhereInput,
  Prisma.CallLogOrderByWithRelationInput
>;

/** เรียงตามลูกค้าและ Ticket มีสองช่วง แถวที่ไม่มีค่าอยู่ท้ายทั้งสองทิศ. */
export function callLogSegments(sort: string | undefined): CallLogSegment[] {
  const direction = sort?.startsWith('-') ? 'desc' : 'asc';
  const last = [{ contactedAt: 'desc' as const }, { id: 'asc' as const }];
  const all = (
    first: Prisma.CallLogOrderByWithRelationInput,
  ): CallLogSegment[] => [{ where: {}, orderBy: [first, ...last] }];

  switch (sort?.replace(/^-/, '')) {
    case 'no':
      return all({ callLogNo: direction });
    case 'type':
      return all({ type: { name: direction } });
    case 'follow_up_at':
      return all({ followUpAt: { sort: direction, nulls: 'last' } });
    case 'status':
      // new → closed → cancelled เรียงตามตัวอักษรย้อนหลังพอดี
      return all({ status: direction === 'asc' ? 'desc' : 'asc' });
    case 'customer':
      return [
        {
          where: { customerId: { not: null } },
          orderBy: [{ customer: { nameTh: direction } }, ...last],
        },
        {
          where: { customerId: null },
          orderBy: [
            { unlistedCustomerName: { sort: direction, nulls: 'last' } },
            ...last,
          ],
        },
      ];
    case 'ticket':
      return [
        {
          where: { ticket: { isNot: null } },
          orderBy: [{ ticket: { ticketNo: direction } }, ...last],
        },
        { where: { ticket: { is: null } }, orderBy: last },
      ];
    case 'contacted_at':
      return all({ contactedAt: direction });
    default:
      return all({ contactedAt: 'desc' });
  }
}
