import { readSegments } from './segments';

const lists: Record<string, number[]> = { a: [1, 2, 3], b: [], c: [4, 5] };
const read = (skip: number, take: number) =>
  readSegments(
    Object.keys(lists).map((where) => ({ where, orderBy: [] })),
    { skip, take },
    ({ where }, page) =>
      Promise.resolve(lists[where].slice(page.skip, page.skip + page.take)),
    (where) => Promise.resolve(lists[where].length),
  );

describe('รายการที่ต่อกันหลายช่วง', () => {
  it('แบ่งหน้าข้ามช่วงไม่ซ้ำและไม่ตก', async () => {
    expect(await read(0, 2)).toEqual([1, 2]);
    expect(await read(2, 2)).toEqual([3, 4]);
    expect(await read(4, 2)).toEqual([5]);
    expect(await read(6, 2)).toEqual([]);
  });
});
