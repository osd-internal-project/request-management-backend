import type { Prisma, SlaState } from '@prisma/client';
import { slaStatusOf, type ClockFacts } from '../sla/sla-status';
import { overdueClockWhere } from './requests.service';

/** Just the operators `overdueClockWhere` uses, evaluated the way Postgres would. */
function matches(where: Prisma.SlaClockWhereInput, clock: ClockFacts): boolean {
  if (where.OR && !(where.OR as Prisma.SlaClockWhereInput[]).some((w) => matches(w, clock))) return false;
  if ('dueFixed' in where && (clock.dueFixed ?? null) !== where.dueFixed) return false;
  const state = where.state as SlaState | { in: SlaState[] } | undefined;
  if (typeof state === 'string' && clock.state !== state) return false;
  if (state && typeof state === 'object' && !state.in.includes(clock.state)) return false;
  if (where.breachedAt && clock.breachedAt === null) return false;
  const due = where.dueAt as { lt: Date } | undefined;
  if (due && !(clock.dueAt < due.lt)) return false;
  return true;
}

describe('Phase 3: "เฉพาะเกินกำหนด" lists exactly what slaStatusOf calls overdue', () => {
  const now = new Date();
  const past = new Date(now.getTime() - 3_600_000);
  const future = new Date(now.getTime() + 3_600_000);
  const states: SlaState[] = ['running', 'paused', 'met', 'breached', 'cancelled'];

  const clocks: ClockFacts[] = states.flatMap((state) =>
    [past, future].flatMap((dueAt) =>
      [null, past].flatMap((breachedAt) =>
        [null, false, true].map((dueFixed) => ({ state, dueAt, breachedAt, dueFixed })),
      ),
    ),
  );

  it.each(clocks.map((c) => [c.state, c.dueAt === past ? 'past due' : 'not due', c.breachedAt ? 'marked' : 'unmarked', `dueFixed ${c.dueFixed}`, c]))(
    '%s, %s, %s, %s',
    (_s, _d, _b, _f, clock) => {
      const c = clock as ClockFacts;
      expect(matches(overdueClockWhere(), c)).toBe(slaStatusOf(c, new Date()) === 'overdue');
    },
  );

  it('leaves out a request that finished late', () => {
    expect(matches(overdueClockWhere(), { state: 'breached', dueAt: past, breachedAt: past })).toBe(false);
  });
});
