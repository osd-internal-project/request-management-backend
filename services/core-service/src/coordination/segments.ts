/**
 * รายการเรียงต่อกันเป็นช่วง. ปกติมีช่วงเดียว มีหลายช่วงเมื่อ Prisma สั่งลำดับนั้น
 * ในคำสั่งเดียวไม่ได้ เช่น แถวที่ไม่มี relation ต้องอยู่ท้ายทั้งสองทิศ.
 */
export interface Segment<Where, OrderBy> {
  where: Where;
  orderBy: OrderBy[];
}

/** อ่าน `take` แถวข้ามช่วง โดยข้าม `skip` แถวแรกของทั้งรายการ. */
export async function readSegments<Where, OrderBy, Row>(
  segments: readonly Segment<Where, OrderBy>[],
  { skip, take }: { skip: number; take: number },
  find: (
    segment: Segment<Where, OrderBy>,
    page: { skip: number; take: number },
  ) => Promise<Row[]>,
  count: (where: Where) => Promise<number>,
): Promise<Row[]> {
  const rows: Row[] = [];
  let before = 0;
  for (const segment of segments) {
    const left = take - rows.length;
    if (left <= 0) break;
    const page = { skip: Math.max(0, skip - before), take: left };
    rows.push(...(await find(segment, page)));
    if (segments.length > 1) before += await count(segment.where);
  }
  return rows;
}
