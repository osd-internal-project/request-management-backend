import type { Prisma } from '@prisma/client';
import { personMatchWhere } from './requests.service';

interface Person {
  displayName: string;
  email: string | null;
  username: string;
  employeeId: string | null;
}

/** `contains` + `insensitive`, evaluated the way Postgres ILIKE would. */
function matches(where: Prisma.UserWhereInput, person: Person): boolean {
  return (where.OR as Prisma.UserWhereInput[]).some((clause) =>
    Object.entries(clause).some(([field, filter]) => {
      const value = person[field as keyof Person];
      const { contains } = filter as { contains: string };
      return value !== null && value.toLowerCase().includes(contains.toLowerCase());
    }),
  );
}

describe('ค้นคำขอจากข้อมูลคน (14 Dec 2026)', () => {
  const somchai: Person = {
    displayName: 'สมชาย ใจดี',
    email: 'Somchai.J@osd.co.th',
    username: 'somchaij',
    employeeId: 'EMP-094',
  };
  const noStaffNo: Person = { ...somchai, employeeId: null, email: null };

  it.each([
    ['ชื่อบางส่วน', 'ใจดี'],
    ['อีเมล ตัวพิมพ์ต่างกัน', 'somchai.j@'],
    ['username', 'somchaij'],
    ['รหัสพนักงาน', 'emp-094'],
  ])('พบด้วย%s', (_label, term) => {
    expect(matches(personMatchWhere(term), somchai)).toBe(true);
  });

  it('ไม่พบเมื่อไม่มีช่องไหนตรง', () => {
    expect(matches(personMatchWhere('EMP-095'), somchai)).toBe(false);
  });

  it('คนที่ไม่มีรหัสหรืออีเมลยังค้นจากชื่อได้ และไม่พังที่ค่าว่าง', () => {
    expect(matches(personMatchWhere('EMP-094'), noStaffNo)).toBe(false);
    expect(matches(personMatchWhere('สมชาย'), noStaffNo)).toBe(true);
  });
});
