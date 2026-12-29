import type { Prisma } from '@prisma/client';
import type { ListCallLogsQueryDto, StatusFilter } from './call-logs.dto';

const DAY_MS = 86_400_000;
const bangkokMidnight = (day: string) => new Date(`${day}T00:00:00+07:00`);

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
  const digits = q.replace(/[\s()-]/g, '');
  const phone = /^\+?\d{3,}$/.test(digits)
    ? [
        { contactPhone: { contains: digits } },
        { callerPhone: { contains: digits } },
      ]
    : [];
  return {
    OR: [
      { callLogNo: text },
      { subject: text },
      { unlistedCustomerName: text },
      { contactName: text },
      { contactEmail: text },
      { callerName: text },
      { callerEmail: text },
      {
        customer: {
          OR: [{ nameTh: text }, { nameEn: text }, { customerCode: text }],
        },
      },
      ...phone,
    ],
  };
}

/** ตัวกรองของรายการ ใช้ชุดเดียวกับจำนวนบนแท็บ. ไม่รวมสิทธิ์และแท็บ. */
export function callLogFilters(
  query: ListCallLogsQueryDto,
): Prisma.CallLogWhereInput {
  const q = query.q?.trim();
  return {
    AND: [
      ...(q ? [matching(q)] : []),
      ...(query.status?.length
        ? [{ OR: query.status.map((status) => STATUS_WHERE[status]) }]
        : []),
      ...(query.type_id ? [{ typeId: query.type_id }] : []),
      ...(query.channel_id ? [{ channelId: query.channel_id }] : []),
      ...(query.customer_id ? [{ customerId: query.customer_id }] : []),
      ...(query.from
        ? [{ contactedAt: { gte: bangkokMidnight(query.from) } }]
        : []),
      ...(query.to
        ? [
            {
              contactedAt: {
                lt: new Date(bangkokMidnight(query.to).getTime() + DAY_MS),
              },
            },
          ]
        : []),
    ],
  };
}

export interface Segment {
  where: Prisma.CallLogWhereInput;
  orderBy: Prisma.CallLogOrderByWithRelationInput[];
}

/**
 * รายการเรียงต่อกันเป็นช่วง. ปกติมีช่วงเดียว เรียงตามลูกค้ามีสองช่วง: ลูกค้าในทะเบียน
 * แล้วต่อด้วยชื่อที่พิมพ์เองกับใบที่ไม่ระบุ เพราะ Prisma สั่งให้แถวที่ไม่มี relation
 * ไปอยู่ท้ายไม่ได้ และแถวที่ไม่มีค่าต้องอยู่ท้ายทั้งสองทิศ.
 */
export function callLogSegments(sort: string | undefined): Segment[] {
  const direction = sort?.startsWith('-') ? 'desc' : 'asc';
  const last = [{ contactedAt: 'desc' as const }, { id: 'asc' as const }];
  const all = (first: Prisma.CallLogOrderByWithRelationInput): Segment[] => [
    { where: {}, orderBy: [first, ...last] },
  ];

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
    case 'contacted_at':
      return all({ contactedAt: direction });
    default:
      return all({ contactedAt: 'desc' });
  }
}
