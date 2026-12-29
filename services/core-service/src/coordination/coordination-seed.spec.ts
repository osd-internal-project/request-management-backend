import {
  jobTypeRows,
  optionRows,
  symptomRows,
  workTypeRows,
} from '../../../../libs/prisma/coordination-seed';
import {
  OPTION_KINDS,
  REQUEST_TYPES,
  SUB_STATUS_OF,
} from './coordination-options';
import { groupSymptoms } from './symptom-groups';

const same = (name: string) => name;
const options = optionRows('osd', 'seed');
const workTypes = workTypeRows('osd', 'seed');
const products = workTypes.filter((row) => row.level === 3);
const symptoms = symptomRows('osd', 'seed', same, same);

/** จำนวนตรงกับเอกสาร master data ที่ผู้ใช้ตรวจแล้ว. */
describe('ค่าตั้งต้นของ Call log และ Ticket', () => {
  it('ตัวเลือก 7 ชุด รวม 81 รายการ', () => {
    const count = (kind: string) =>
      options.filter((row) => row.kind === kind).length;
    expect(
      Object.fromEntries(OPTION_KINDS.map((kind) => [kind, count(kind)])),
    ).toEqual({
      call_log_type: 13,
      channel: 5,
      sub_status: 27,
      cause: 15,
      solution_type: 5,
      priority: 4,
      work_log_type: 12,
    });
    expect(options).toHaveLength(81);
  });

  it('รหัสไม่ซ้ำในชุดเดียวกัน จึงรันซ้ำได้โดยไม่เพิ่มแถว', () => {
    const keys = options.map((row) => `${row.kind}/${row.code}`);
    expect(new Set(keys).size).toBe(keys.length);
    const codes = workTypes.map((row) => row.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('มีแค่ Cancel Mail ที่ไม่ต้องลงผล และมีแค่ Customer Error ที่ปิดใช้', () => {
    const named = (test: (row: Record<string, unknown>) => boolean) =>
      options.filter(test).map((row) => row.name.split(' To ')[0]);
    expect(named((row) => row.requiresResult === false)).toEqual([
      'Cancel Mail',
    ]);
    expect(named((row) => row.active === false)).toEqual(['Customer Error']);
  });

  it('สถานะย่อยใช้กับสถานะที่มีจริง', () => {
    const used = options
      .filter((row) => row.kind === 'sub_status')
      .map((row) => (row as { forStatus?: string }).forStatus);
    expect(new Set(used)).toEqual(new Set(SUB_STATUS_OF));
  });

  it('Job Type 24 รายการ 9 รายการยังไม่ตั้งเวลา', () => {
    const jobs = jobTypeRows('osd', 'seed', same);
    expect(jobs).toHaveLength(24);
    expect(jobs.filter((job) => job.hours === null)).toHaveLength(9);
    expect(
      jobs
        .flatMap((job) => job.requestTypes)
        .filter((type) => !(REQUEST_TYPES as readonly string[]).includes(type)),
    ).toEqual([]);
  });

  it('สินค้า 69 รายการ ทุกแถวมีแม่ที่อยู่ก่อนหน้า', () => {
    expect(products).toHaveLength(69);
    const seen = new Set<string>();
    for (const row of workTypes) {
      expect(row.parentId === null || seen.has(row.parentId)).toBe(true);
      expect(row.parentId === null).toBe(row.level === 1);
      seen.add(row.id);
    }
  });

  it('อาการ 58 แบบ 162 แถว อ้างสินค้าและ Priority ที่มีจริงทุกแถว', () => {
    expect(symptoms).toHaveLength(162);
    expect(new Set(symptoms.map((row) => row.name)).size).toBe(58);

    const names = new Set(products.map((row) => row.name));
    const priorities = new Set(
      options.filter((row) => row.kind === 'priority').map((row) => row.name),
    );
    expect(symptoms.filter((row) => !names.has(row.workTypeId))).toEqual([]);
    expect(symptoms.filter((row) => !priorities.has(row.priorityId))).toEqual(
      [],
    );
    const keys = symptoms.map((row) =>
      [row.workTypeId, row.name, row.priorityId].join('|'),
    );
    expect(new Set(keys).size).toBe(162);
  });

  it('หน้าตั้งค่ารวม 162 แถวกลับเป็นกลุ่มที่แก้ได้ โดยไม่มีแถวหาย', () => {
    const groups = groupSymptoms(
      symptoms.map((row, index) => ({
        ...row,
        id: String(index),
        active: true,
      })),
    );
    expect(groups.flatMap((group) => group.ids)).toHaveLength(162);
    expect(new Set(groups.map((group) => group.name)).size).toBe(58);
  });
});
