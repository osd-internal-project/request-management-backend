import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { changesBetween } from './changes';
import { callLogFilters, callLogSegments } from './call-log-query';
import { ListCallLogsQueryDto } from './call-logs.dto';

const query = (input: object) => plainToInstance(ListCallLogsQueryDto, input);
const filters = (input: object) => callLogFilters(query(input)).AND;

describe('ตัวกรองของรายการ Call log', () => {
  it('งานค้างคือเปิดอยู่ หรือปิดแล้วแต่ยังรอติดตาม', () => {
    expect(filters({ status: 'pending' })).toEqual([
      {
        OR: [
          {
            OR: [
              { status: 'new' },
              { status: 'closed', followUpAt: { not: null } },
            ],
          },
        ],
      },
    ]);
  });

  it('เลือกได้หลายสถานะ และไม่รับสถานะที่ไม่รู้จัก', async () => {
    expect(filters({ status: 'new,cancelled' })).toEqual([
      { OR: [{ status: 'new' }, { status: 'cancelled' }] },
    ]);
    await expect(validate(query({ status: 'new,foo' }))).resolves.toHaveLength(
      1,
    );
  });

  it('ช่วงวันที่นับตามเวลาไทย และรวมวันสุดท้ายทั้งวัน', () => {
    expect(filters({ from: '2026-12-25', to: '2026-12-25' })).toEqual([
      {
        contactedAt: {
          gte: new Date('2026-12-24T17:00:00Z'),
          lt: new Date('2026-12-25T17:00:00Z'),
        },
      },
    ]);
  });

  it('ค้นด้วยเบอร์ที่พิมพ์ขีดเจอเบอร์ที่เก็บเป็นตัวเลขล้วน', () => {
    expect(JSON.stringify(filters({ q: '081-000 0001' }))).toContain(
      '{"contactPhone":{"contains":"0810000001"}}',
    );
    expect(JSON.stringify(filters({ q: 'มานี' }))).not.toContain(
      'contactPhone',
    );
  });
});

describe('การเรียง', () => {
  it('เรียงตามลูกค้า ใบที่ไม่มีลูกค้าในทะเบียนอยู่ท้ายทั้งสองทิศ', () => {
    for (const sort of ['customer', '-customer']) {
      expect(callLogSegments(sort).map(({ where }) => where)).toEqual([
        { customerId: { not: null } },
        { customerId: null },
      ]);
    }
  });

  it('ไม่ระบุหรือไม่รู้จัก เรียงที่ติดต่อล่าสุดก่อน', () => {
    for (const sort of [undefined, 'evil'])
      expect(callLogSegments(sort)[0].orderBy[0]).toEqual({
        contactedAt: 'desc',
      });
  });
});

describe('ประวัติการแก้', () => {
  const facts = {
    customer: 'ก',
    contact: null as string | null,
    caller: null,
    location: null,
    distance: null,
    asset: null,
    contract: null as string | null,
    channel: null,
    contacted_at: null,
    appointment_at: null,
    subject: 'เดิม',
    type: 'ป',
    work_type: null,
    result: null as string | null,
    detail: null as string | null,
  };

  it('เก็บเดิมและใหม่ เฉพาะช่องที่เปลี่ยน', () => {
    expect(changesBetween(facts, { ...facts, subject: 'ใหม่' })).toEqual([
      { field: 'subject', from: 'เดิม', to: 'ใหม่' },
    ]);
    expect(changesBetween(facts, { ...facts, contact: '' })).toEqual([]);
  });

  it('รายละเอียด ผลลัพธ์ และสัญญา บอกแค่ว่าแก้', () => {
    expect(
      changesBetween(facts, {
        ...facts,
        detail: 'x',
        result: 'y',
        contract: 'ลับ',
      }),
    ).toEqual([
      { field: 'contract' },
      { field: 'result' },
      { field: 'detail' },
    ]);
  });
});
