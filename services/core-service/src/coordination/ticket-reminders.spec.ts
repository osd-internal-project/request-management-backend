import {
  TICKET_REMINDER_RULES,
  type TicketReminderRule,
} from '../notifications/coordination-notification-rules';
import {
  effectiveRule,
  ruleOf,
  type EffectiveRule,
} from '../notifications/notification-rules';
import { DEFAULT_CALENDAR } from '../sla/business-hours';
import type { ClockView } from './ticket-clock';
import {
  dueReminders,
  durationText,
  type ReminderFacts,
} from './ticket-reminders';

const CALENDAR = {
  ...DEFAULT_CALENDAR,
  breakStartMinute: 720,
  breakEndMinute: 780,
};
/** จันทร์ 21 ธ.ค. 2569 เวลาไทย. */
const at = (time: string, day = 21) => new Date(`2026-12-${day}T${time}+07:00`);

function rulesWith(change: Partial<Record<TicketReminderRule, object>> = {}) {
  return new Map<string, EffectiveRule>(
    TICKET_REMINDER_RULES.map((code) => [
      code,
      { ...effectiveRule(ruleOf(code)!, null), ...change[code] },
    ]),
  );
}
const off = { enabled: false };

/** งาน 10 ชม. นับทุกชั่วโมง ใช้ไปแล้ว `used` ชม. */
const clock = (used: number, more: Partial<ClockView> = {}): ClockView => ({
  state: 'running',
  hours: 10,
  coverage: '24',
  startAt: at('08:30'),
  dueAt: at('18:30'),
  leftMs: (10 - used) * 3_600_000,
  waiting: false,
  near: false,
  late: used > 10,
  result: null,
  ...more,
});

const working = (more: Partial<ReminderFacts> = {}): ReminderFacts => ({
  status: 'in_progress',
  since: at('08:30'),
  appointmentAt: null,
  clock: null,
  replannedAt: null,
  sent: [],
  ...more,
});

const codes = (
  facts: ReminderFacts,
  now = at('10:00'),
  rules = rulesWith(),
): TicketReminderRule[] =>
  dueReminders(facts, rules, CALENDAR, now).map(({ code }) => code);

describe('เตือนตามเวลา 9 กติกา', () => {
  describe('ยังไม่มีคนรับ', () => {
    const waiting = (more: Partial<ReminderFacts> = {}) =>
      working({ status: 'new', ...more });

    it('ครบ 15 นาทีหลังส่งมา ครั้งเดียว', () => {
      expect(codes(waiting(), at('08:44:59'))).toEqual([]);
      expect(codes(waiting(), at('08:45'))).toEqual(['ticket.unaccepted']);
      const sent = [{ code: 'ticket.unaccepted', at: at('08:45') } as const];
      expect(codes(waiting({ sent }), at('16:00'))).toEqual([]);
    });

    it('มีวันนัดนับจากวันนัด', () => {
      const facts = waiting({ appointmentAt: at('13:00') });
      expect(codes(facts, at('13:14'))).toEqual([]);
      expect(codes(facts, at('13:15'))).toEqual(['ticket.unaccepted']);
    });

    it('ส่งต่อให้คนใหม่แล้วเตือนใหม่ได้', () => {
      const sent = [{ code: 'ticket.unaccepted', at: at('08:45') } as const];
      expect(codes(waiting({ since: at('10:00'), sent }), at('10:15'))).toEqual(
        ['ticket.unaccepted'],
      );
    });

    it('งานในเวลาทำการไม่นับกลางคืน งาน 24 ชม. นับ', () => {
      const late = { since: at('17:25') };
      expect(codes(waiting(late), at('20:00'))).toEqual([]);
      expect(codes(waiting(late), at('08:40', 22))).toEqual([
        'ticket.unaccepted',
      ]);
      expect(codes(waiting({ ...late, clock: clock(0) }), at('17:40'))).toEqual(
        ['ticket.unaccepted'],
      );
    });
  });

  it.each([
    [4.9, []],
    [5, ['ticket.time_first']],
    [7.4, ['ticket.time_first']],
    [7.5, ['ticket.time_first', 'ticket.time_second']],
    [8.71, ['ticket.time_third', 'ticket.time_second']],
    [10, ['ticket.time_third', 'ticket.due']],
    [10.17, ['ticket.overdue', 'ticket.due']],
    [10.34, ['ticket.overdue', 'ticket.overdue_head']],
  ])(
    'ใช้ไป %s จาก 10 ชม. ส่งเฉพาะขั้นล่าสุดของผู้รับและของหัวหน้า',
    (used, expected) => {
      expect(codes(working({ clock: clock(used) }))).toEqual(expected);
    },
  );

  it('แต่ละขั้นส่งครั้งเดียว และขั้นก่อนหน้าไม่ย้อนกลับมา', () => {
    const sent = [
      { code: 'ticket.time_third', at: at('09:00') },
      { code: 'ticket.time_second', at: at('09:00') },
    ] as const;
    expect(codes(working({ clock: clock(9), sent }))).toEqual([]);
  });

  it('แก้งานจนเวลาเปลี่ยนแล้วเริ่มเตือนใหม่', () => {
    const sent = [{ code: 'ticket.time_first', at: at('09:00') } as const];
    expect(
      codes(working({ clock: clock(5), sent, replannedAt: at('09:30') })),
    ).toEqual(['ticket.time_first']);
  });

  it('เกินกำหนดแล้วซ้ำทุก 1 ชม. เฉพาะเวลาทำการ ไม่นับพักเที่ยงและกลางคืน', () => {
    const facts = (last: Date) =>
      working({
        clock: clock(12),
        sent: [
          { code: 'ticket.overdue', at: last },
          { code: 'ticket.overdue_head', at: last },
        ],
      });
    const both = ['ticket.overdue', 'ticket.overdue_head'];
    expect(codes(facts(at('09:00')), at('09:59'))).toEqual([]);
    expect(codes(facts(at('09:00')), at('10:00'))).toEqual(both);
    expect(codes(facts(at('11:30')), at('13:29'))).toEqual([]);
    expect(codes(facts(at('11:30')), at('13:30'))).toEqual(both);
    expect(codes(facts(at('17:00')), at('23:00'))).toEqual([]);
    expect(codes(facts(at('17:00')), at('09:00', 22))).toEqual(both);
  });

  it('ยังไม่ถึงวันนัด หยุดนับ หรือไม่ได้ตั้งเวลา ไม่เตือนเรื่องเวลา', () => {
    expect(codes(working({ clock: clock(0, { waiting: true }) }))).toEqual([]);
    expect(codes(working({ clock: clock(12, { state: 'paused' }) }))).toEqual(
      [],
    );
    expect(codes(working())).toEqual([]);
  });

  it('พักครบ 4 ชม.ทำการ ซ้ำทุก 4 ชม.', () => {
    const held = (sent: ReminderFacts['sent'] = []) =>
      working({ status: 'on_hold', since: at('09:00'), sent });
    expect(codes(held(), at('13:59'))).toEqual([]);
    expect(codes(held(), at('14:00'))).toEqual(['ticket.on_hold']);
    const sent = [{ code: 'ticket.on_hold', at: at('14:00') } as const];
    expect(codes(held(sent), at('17:30'))).toEqual([]);
    expect(codes(held(sent), at('09:00', 22))).toEqual(['ticket.on_hold']);
    // พักรอบใหม่เริ่มนับใหม่
    expect(
      codes(
        working({ status: 'on_hold', since: at('15:00'), sent }),
        at('17:00'),
      ),
    ).toEqual([]);
  });

  it('เสร็จแล้วไม่ปิด 1 วันทำการ ซ้ำวันละครั้ง ข้ามวันหยุด', () => {
    const done = (since: Date, sent: ReminderFacts['sent'] = []) =>
      working({ status: 'finished', since, sent });
    expect(codes(done(at('10:00')), at('09:59', 22))).toEqual([]);
    expect(codes(done(at('10:00')), at('10:00', 22))).toEqual([
      'ticket.uncompleted',
    ]);
    // ศุกร์ 25 → จันทร์ 28
    expect(codes(done(at('10:00', 25)), at('12:00', 27))).toEqual([]);
    expect(codes(done(at('10:00', 25)), at('10:00', 28))).toEqual([
      'ticket.uncompleted',
    ]);
    const sent = [{ code: 'ticket.uncompleted', at: at('10:00', 22) } as const];
    expect(codes(done(at('10:00'), sent), at('17:00', 22))).toEqual([]);
    expect(codes(done(at('10:00'), sent), at('10:00', 23))).toEqual([
      'ticket.uncompleted',
    ]);
  });

  it('ปิดกติกาแล้วไม่ส่ง และขั้นก่อนหน้าของสายเดียวกันยังทำงาน', () => {
    for (const code of TICKET_REMINDER_RULES) {
      const rules = rulesWith({ [code]: off });
      for (const facts of [
        working({ status: 'new', clock: clock(5) }),
        working({ clock: clock(7.5) }),
        working({ clock: clock(9) }),
        working({ clock: clock(10) }),
        working({ clock: clock(11) }),
        working({ status: 'on_hold' }),
        working({ status: 'finished' }),
      ])
        expect(codes(facts, at('17:00', 23), rules)).not.toContain(code);
    }
    expect(
      codes(
        working({ clock: clock(11) }),
        at('10:00'),
        rulesWith({ 'ticket.overdue': off }),
      ),
    ).toEqual(['ticket.time_third', 'ticket.overdue_head']);
  });

  it('รอผู้เปิดแก้ไข ปิดสมบูรณ์ และยกเลิก ไม่เตือน', () => {
    for (const status of ['returned', 'completed', 'cancelled'] as const)
      expect(
        codes(working({ status, clock: clock(12) }), at('10:00', 23)),
      ).toEqual([]);
  });
});

it('เวลาที่ผ่านไปอ่านเป็นชั่วโมงและนาที', () => {
  expect(durationText(10 * 60_000)).toBe('10 นาที');
  expect(durationText(80 * 60_000)).toBe('1 ชม. 20 นาที');
  expect(durationText(4 * 3_600_000)).toBe('4 ชม.');
});
