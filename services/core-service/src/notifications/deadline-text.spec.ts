import { bangkokDateTime, timeLeft } from './deadline-text';
import { NOTIFICATION_TEMPLATES } from './notification-templates';

const MINUTE = 60_000;

describe('R9 (S5): the warning says the time really left', () => {
  it.each([
    [2 * 24 * 60 + 3 * 60 + 5, '2 วัน 3 ชั่วโมง'],
    [24 * 60, '1 วัน'],
    [3 * 60 + 20, '3 ชั่วโมง 20 นาที'],
    [4 * 60, '4 ชั่วโมง'],
    [20, '20 นาที'],
    [0.5, 'ไม่ถึง 1 นาที'],
    [-5, 'ไม่ถึง 1 นาที'],
  ])('%s minutes → %s', (minutes, text) => {
    expect(timeLeft(minutes * MINUTE)).toBe(text);
  });

  it('prints the deadline in Bangkok, Buddhist era', () => {
    expect(bangkokDateTime(new Date('2027-01-15T10:30:00Z'))).toBe(
      '15/01/2570 17:30',
    );
  });

  it('no fixed number of hours is left in the wording', () => {
    const warning = NOTIFICATION_TEMPLATES.find(
      (template) => template.eventType === 'sla.warning',
    );

    expect(warning?.body).toContain('{{time_left}}');
    expect(warning?.body).toContain('{{due_at}}');
    expect(warning?.body).not.toMatch(/\d/);
  });
});
