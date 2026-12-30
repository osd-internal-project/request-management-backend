import { groupSymptoms, type SymptomRow } from './symptom-groups';

let next = 0;
const row = (over: Partial<SymptomRow>): SymptomRow => ({
  id: `s${(next += 1)}`,
  workTypeId: 'sip',
  requestType: 'Incident',
  name: 'โทรออกไม่ได้',
  priorityId: 'major',
  hours: 6,
  coverage: '24',
  active: true,
  ...over,
});

describe('groupSymptoms', () => {
  it('สินค้าที่เวลาตรงกันทุกระดับอยู่กลุ่มเดียว แม้ลำดับ Priority สลับกัน', () => {
    const groups = groupSymptoms([
      row({}),
      row({ priorityId: 'minor', hours: 24 }),
      row({ workTypeId: 'pri', priorityId: 'minor', hours: 24 }),
      row({ workTypeId: 'pri' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      workTypeIds: ['sip', 'pri'],
      levels: [
        { priorityId: 'major', hours: 6 },
        { priorityId: 'minor', hours: 24 },
      ],
    });
    expect(groups[0].ids).toHaveLength(4);
  });

  it.each([
    ['เวลาต่างกัน', { hours: 48 }],
    ['ปิดใช้', { active: false }],
    ['Request Type ต่างกัน', { requestType: null }],
    ['ชื่อต่างกัน', { name: 'สายหลุด' }],
  ])('แยกกลุ่มเมื่อ%s', (_, over) => {
    expect(
      groupSymptoms([row({}), row({ workTypeId: 'pstn', ...over })]),
    ).toHaveLength(2);
  });
});
