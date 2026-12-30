import type { WorkingCalendar } from '../sla/business-hours';
import {
  clockView,
  readClock,
  workingCalendar,
  type ClockPlan,
  type StatusEntry,
} from './ticket-clock';
import type { TicketStatus } from './ticket-rules';

/** จันทร์–ศุกร์ 08:30–17:30 พัก 12:00–13:00 = วันละ 8 ชั่วโมง. */
const calendar: WorkingCalendar = {
  workdayStartMinute: 510,
  workdayEndMinute: 1050,
  breakStartMinute: 720,
  breakEndMinute: 780,
  workingWeekdays: [1, 2, 3, 4, 5],
  holidays: [],
  timeZone: 'Asia/Bangkok',
};
/** ธ.ค. 2569: 21 คือวันจันทร์. */
const at = (day: number, time: string) =>
  new Date(`2026-12-${day}T${time}:00+07:00`);
const history = (...entries: [TicketStatus, number, string][]): StatusEntry[] =>
  entries.map(([status, day, time]) => ({ status, at: at(day, time) }));

const plan = (over: Partial<ClockPlan> = {}): ClockPlan => ({
  startAt: at(21, '09:00'),
  budgetHours: 6,
  coverage: '24',
  ...over,
});
const read = (entries: StatusEntry[], over?: Partial<ClockPlan>) =>
  readClock(plan(over), entries, calendar);
const view = (entries: StatusEntry[], now: Date, over?: Partial<ClockPlan>) =>
  clockView({ ...plan(over), ...read(entries, over) }, calendar, now);

const OPENED = ['new', 21, '09:00'] as [TicketStatus, number, string];
const TAKEN = ['in_progress', 21, '10:00'] as [TicketStatus, number, string];

describe('นาฬิกาของ Ticket', () => {
  it('ใหม่และกำลังทำ: เดินจากตอนสร้าง', () => {
    const clock = read(history(OPENED, TAKEN));
    expect(clock).toMatchObject({
      state: 'running',
      dueAt: at(21, '15:00'),
      result: null,
    });
    expect(view(history(OPENED), at(21, '12:00'))).toMatchObject({
      leftMs: 3 * 3_600_000,
      near: false,
      late: false,
    });
  });

  it('มีวันนัด: นับจากวันนัด ก่อนถึงวันนัดยังไม่เดิน', () => {
    const over = { startAt: at(23, '09:00') };
    expect(read(history(OPENED), over).dueAt).toEqual(at(23, '15:00'));
    expect(view(history(OPENED), at(22, '09:00'), over)).toMatchObject({
      waiting: true,
      near: false,
      leftMs: 6 * 3_600_000,
    });
  });

  it('เวลาทำการ: ข้ามพักเที่ยง กลางคืน และวันหยุด', () => {
    const over = { coverage: '8', budgetHours: 16 } as const;
    expect(read(history(OPENED), over).dueAt).toEqual(at(23, '09:00'));
    expect(
      read(history(['new', 25, '16:30']), {
        ...over,
        budgetHours: 2,
        startAt: at(25, '16:30'),
      }).dueAt,
    ).toEqual(at(28, '09:30'));
  });

  it('พัก: หยุด แล้วกำหนดเลื่อนตามเมื่อกลับมาทำ', () => {
    const held = history(OPENED, TAKEN, ['on_hold', 21, '11:00']);
    expect(read(held)).toMatchObject({ state: 'paused' });
    // หยุดแล้วเวลาที่เหลือไม่ลด ผ่านไปกี่วันก็ไม่เกิน
    expect(view(held, at(24, '09:00'))).toMatchObject({
      leftMs: 4 * 3_600_000,
      late: false,
      near: false,
    });
    const back = [...held, ...history(['in_progress', 21, '13:00'])];
    expect(read(back).dueAt).toEqual(at(21, '17:00'));
  });

  it('รอผู้เปิดแก้ไข: หยุด ส่งใหม่แล้วเดินต่อทันทีแม้ยังไม่มีคนรับ', () => {
    const sentBack = history(OPENED, ['returned', 21, '10:00']);
    expect(read(sentBack).state).toBe('paused');
    const again = [...sentBack, ...history(['new', 21, '12:00'])];
    expect(read(again)).toMatchObject({
      state: 'running',
      dueAt: at(21, '17:00'),
    });
  });

  it('ส่งกลับก่อนถึงวันนัด ไม่ทำให้กำหนดเลื่อน', () => {
    const over = { startAt: at(23, '09:00') };
    const entries = history(
      OPENED,
      ['returned', 21, '10:00'],
      ['new', 22, '10:00'],
    );
    expect(read(entries, over).dueAt).toEqual(at(23, '15:00'));
  });

  it('เปลี่ยนผู้รับ: เดินต่อ ไม่เริ่มใหม่', () => {
    const entries = history(OPENED, TAKEN, ['new', 21, '12:00']);
    expect(read(entries)).toMatchObject({
      state: 'running',
      dueAt: at(21, '15:00'),
    });
  });

  it('เปลี่ยนผู้รับระหว่างพัก: นาฬิกาเดินต่อจากเดิม', () => {
    const entries = history(
      OPENED,
      TAKEN,
      ['on_hold', 21, '11:00'],
      ['new', 21, '12:00'],
    );
    expect(read(entries)).toMatchObject({
      state: 'running',
      dueAt: at(21, '16:00'),
    });
  });

  it('เสร็จ: หยุดและตัดสินทันหรือเกิน ปิดสมบูรณ์แล้วผลไม่เปลี่ยน', () => {
    const done = history(OPENED, TAKEN, ['finished', 21, '14:00']);
    expect(read(done)).toMatchObject({ state: 'stopped', result: 'met' });
    const closed = [...done, ...history(['completed', 28, '09:00'])];
    expect(read(closed)).toMatchObject({ state: 'stopped', result: 'met' });
    const late = history(OPENED, TAKEN, ['finished', 21, '16:30']);
    expect(read(late).result).toBe('late');
    expect(view(late, at(28, '09:00'))).toMatchObject({
      late: true,
      leftMs: -1.5 * 3_600_000,
    });
  });

  it('ตีกลับ: เดินต่อจากเดิม ไม่นับช่วงที่เสร็จ', () => {
    const entries = history(
      OPENED,
      TAKEN,
      ['finished', 21, '14:00'],
      ['in_progress', 22, '14:00'],
    );
    expect(read(entries)).toMatchObject({
      state: 'running',
      result: null,
      dueAt: at(22, '15:00'),
    });
  });

  it('ยกเลิก: หยุดและไม่มีผล', () => {
    const entries = history(OPENED, ['cancelled', 21, '20:00']);
    expect(read(entries)).toMatchObject({ state: 'stopped', result: null });
  });

  it('แก้ประเภทงานกลางทาง: คิดใหม่จากจุดเริ่มเดิม รวมช่วงที่เคยพัก', () => {
    const entries = history(
      OPENED,
      TAKEN,
      ['on_hold', 21, '11:00'],
      ['in_progress', 22, '11:00'],
    );
    // 24 ชม. ต่อวัน: พัก 24 ชม.
    expect(read(entries).dueAt).toEqual(at(22, '15:00'));
    // เวลาทำการ: ช่วงเดียวกันคือ 8 ชม.
    expect(read(entries, { coverage: '8' }).dueAt).toEqual(at(22, '16:00'));
  });

  it('เพิ่มวันหยุดหลังเปิดใบ: ป้ายเกินกับเวลาที่เหลือยังตรงกัน', () => {
    const over = { coverage: '8', budgetHours: 8 } as const;
    const entries = history(OPENED);
    // ครบ 22 ธ.ค. 09:00 แล้ววันที่ 21 ถูกตั้งเป็นวันหยุดทีหลัง
    const later = clockView(
      { ...plan(over), ...read(entries, over) },
      { ...calendar, holidays: ['2026-12-21'] },
      at(22, '11:00'),
    );
    expect(later).toMatchObject({ late: true, leftMs: -2 * 3_600_000 });
  });

  it('ใกล้ครบเมื่อใช้ไป 75% และเกินเมื่อพ้นกำหนด', () => {
    const near = (time: string) => view(history(OPENED), at(21, time)).near;
    expect(near('13:29')).toBe(false);
    expect(near('13:30')).toBe(true);
    expect(near('15:01')).toBe(false);
    expect(view(history(OPENED), at(21, '15:45'))).toMatchObject({
      late: true,
      leftMs: -45 * 60_000,
    });
  });
});

describe('ปฏิทินของบริษัท', () => {
  it('ยังไม่ตั้งใช้ค่ากลาง วันหยุดที่ไม่ใช่ข้อความถูกข้าม', () => {
    expect(workingCalendar(null).workdayStartMinute).toBe(510);
    expect(
      workingCalendar({
        workdayStartMinute: 480,
        workdayEndMinute: 1020,
        breakStartMinute: null,
        breakEndMinute: null,
        workingWeekdays: [1],
        holidays: ['2026-12-31', 5],
      }),
    ).toMatchObject({ workdayStartMinute: 480, holidays: ['2026-12-31'] });
  });
});
