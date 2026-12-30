/**
 * ค่าตั้งต้นของ Call log และ Ticket (docs/features/customer-coordination.md).
 *
 *   yarn coordination:seed            แสดงว่ามีอะไรอยู่แล้วและจะเพิ่มอะไร ไม่เขียน
 *   yarn coordination:seed --apply    เขียนเฉพาะที่ยังไม่มี
 *
 * `COORDINATION_COMPANY` เปลี่ยนบริษัทได้ ค่าเริ่มต้นคือ OSD. ไม่แก้และไม่ลบแถวเดิม:
 * ชื่อและเวลาที่ผู้ดูแลแก้บนหน้าจอคงอยู่. อาการไม่มีรหัสให้จับคู่ จึงลงเฉพาะเมื่อบริษัทยังไม่มีอาการเลย.
 */
import { PrismaClient } from '@prisma/client';
import {
  jobTypeRows,
  optionRows,
  symptomRows,
  workTypeRows,
} from './coordination-seed';

const prisma = new PrismaClient();
const SEED_BY = 'coordination-seed';

const mapOf = (rows: readonly { name: string; id: string }[]) => {
  const ids = new Map(rows.map((row) => [row.name, row.id]));
  return (name: string) => {
    const id = ids.get(name);
    if (!id)
      throw new Error(
        `ไม่พบ "${name}" ในฐานข้อมูล ถูกเปลี่ยนชื่อไปแล้วหรือไม่`,
      );
    return id;
  };
};

async function main() {
  const code = process.env.COORDINATION_COMPANY ?? 'OSD';
  const apply = process.argv.includes('--apply');
  const company = await prisma.company.findUnique({ where: { code } });
  if (!company) throw new Error(`ไม่พบบริษัท ${code}`);
  const where = { companyId: company.id };

  const options = optionRows(company.id, SEED_BY);
  const workTypes = workTypeRows(company.id, SEED_BY);
  const [oldOptions, oldJobs, oldWork, oldSymptoms] = await Promise.all([
    prisma.coordinationOption.findMany({ where }),
    prisma.ticketJobType.findMany({ where, select: { code: true } }),
    prisma.ticketWorkType.findMany({ where, select: { code: true } }),
    prisma.ticketSymptom.count({ where }),
  ]);
  const optionKeys = new Set(
    oldOptions.map((row) => `${row.kind}/${row.code}`),
  );
  const newOptions = options.filter(
    (row) => !optionKeys.has(`${row.kind}/${row.code}`),
  );
  const jobs = jobTypeRows(company.id, SEED_BY, () => '');
  const jobCodes = new Set(oldJobs.map((row) => row.code));

  console.log(`${company.code} (${apply ? 'เขียนจริง' : 'ดูอย่างเดียว'})`);
  console.table({
    ตัวเลือก: { มีแล้ว: oldOptions.length, จะเพิ่ม: newOptions.length },
    'Job Type': {
      มีแล้ว: oldJobs.length,
      จะเพิ่ม: jobs.filter((row) => !jobCodes.has(row.code)).length,
    },
    'สินค้า/บริการ': {
      มีแล้ว: oldWork.length,
      จะเพิ่ม: oldWork.length ? 0 : workTypes.length,
    },
    อาการ: {
      มีแล้ว: oldSymptoms,
      จะเพิ่ม: oldSymptoms
        ? 0
        : symptomRows(
            company.id,
            SEED_BY,
            () => '',
            () => '',
          ).length,
    },
  });
  if (!apply) return;

  await prisma.$transaction(
    async (tx) => {
      await tx.coordinationOption.createMany({ data: newOptions });
      const priorityId = mapOf(
        await tx.coordinationOption.findMany({
          where: { ...where, kind: 'priority' },
        }),
      );
      await tx.ticketJobType.createMany({
        data: jobTypeRows(company.id, SEED_BY, priorityId).filter(
          (row) => !jobCodes.has(row.code),
        ),
      });
      // แม่ลูกอ้างกันด้วย id ที่สร้างในรอบนี้ จึงลงทั้งต้นไม้หรือไม่ลงเลย
      if (!oldWork.length)
        await tx.ticketWorkType.createMany({ data: workTypes });
      if (!oldSymptoms) {
        const workTypeId = mapOf(
          await tx.ticketWorkType.findMany({ where: { ...where, level: 3 } }),
        );
        await tx.ticketSymptom.createMany({
          data: symptomRows(company.id, SEED_BY, workTypeId, priorityId),
        });
      }
    },
    { timeout: 60_000 },
  );
  console.log('บันทึกแล้ว');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
