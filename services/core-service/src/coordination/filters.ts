const DAY_MS = 86_400_000;
const bangkokMidnight = (day: string) => new Date(`${day}T00:00:00+07:00`);

/** ช่วงวันที่ในเวลาไทย รวมวันสุดท้าย. ไม่ใส่ทั้งสองฝั่ง = ไม่กรอง. */
export function dayRange(
  from: string | undefined,
  to: string | undefined,
): { gte?: Date; lt?: Date } | null {
  if (!from && !to) return null;
  return {
    ...(from ? { gte: bangkokMidnight(from) } : {}),
    ...(to ? { lt: new Date(bangkokMidnight(to).getTime() + DAY_MS) } : {}),
  };
}

/** ใบของลูกค้ารายนี้ `branches` รวมสาขาที่มีรายนี้เป็นสำนักงานใหญ่. */
export const ofCustomer = (id: string, branches = false) =>
  branches
    ? { OR: [{ customerId: id }, { customer: { headOfficeId: id } }] }
    : { customerId: id };

/** ค้นด้วยเบอร์ได้ไม่ว่าพิมพ์ขีดหรือไม่ `null` = ไม่ใช่เบอร์. */
export function phoneDigits(q: string): string | null {
  const digits = q.replace(/[\s()-]/g, '');
  return /^\+?\d{3,}$/.test(digits) ? digits : null;
}

/** ช่องของลูกค้าและผู้ติดต่อที่ช่องค้นหาของทั้งสองรายการดู. */
export function contactMatches(q: string) {
  const text = { contains: q, mode: 'insensitive' as const };
  const digits = phoneDigits(q);
  return [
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
    ...(digits
      ? [
          { contactPhone: { contains: digits } },
          { callerPhone: { contains: digits } },
        ]
      : []),
  ];
}
