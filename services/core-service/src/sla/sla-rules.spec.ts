import type { SlaCoverage } from '@prisma/client';
import { SLA_RULES } from '../requests/request-rules';
import { DEFAULT_SEVERITY_TARGETS } from './severity';
import { SlaService } from './sla.service';
import { slaStatusOf } from './sla-status';

/**
 * The clock rules of 28 ธ.ค. 2569, one test per row of the plan
 * (needed-by-date-plan.md §6) and per rule, on a clock that is really written and
 * read back. OSD's hours: 08:30–17:30, lunch 12:00–13:00, Mon–Fri = 8 h a day.
 */
const HOUR = 3_600_000;
const bkk = (local: string) => new Date(`${local}:00+07:00`);
const day = (date: string) => new Date(`${date}T00:00:00Z`);

const MON_4 = bkk('2027-01-04T09:00');
const DUE_15 = bkk('2027-01-15T17:30');

const CALENDAR = {
  workdayStartMinute: 510,
  workdayEndMinute: 1050,
  breakStartMinute: 720,
  breakEndMinute: 780,
  workingWeekdays: [1, 2, 3, 4, 5],
  holidays: [] as string[],
};

const FIXED = {
  type: 'object',
  properties: {
    needed_by: { type: 'string', 'x-bind': 'disbursement.needed_by' },
  },
};

interface Row {
  [key: string]: unknown;
}

function world(
  options: {
    request?: Row;
    type?: Row;
    config?: Row | null;
    steps?: Row[];
    contract?: Row | null;
  } = {},
) {
  const state = {
    request: {
      id: 'req-1',
      companyId: 'osd',
      typeCode: 'IT',
      severity: null,
      refType: null,
      refId: null,
      submittedAt: MON_4,
      slaRules: SLA_RULES,
      neededByDate: null,
      flowVersionId: null,
      typeSnapshot: null,
      dueAt: null,
      ...options.request,
    } as Row,
    type: {
      slaHours: 40,
      slaCoverage: 'H8X5' as SlaCoverage,
      slaStartsAt: 'SUBMIT',
      formSchema: {},
      ...options.type,
    } as Row,
    config: options.config ?? null,
    calendar: { ...CALENDAR },
    clock: null as Row | null,
  };
  const request = () => ({ ...state.request, requestType: { ...state.type } });
  const prisma = {
    slaConfig: { findFirst: jest.fn(() => Promise.resolve(state.config)) },
    holidayCalendar: {
      findUnique: jest.fn(() => Promise.resolve(state.calendar)),
    },
    serviceWorkOrder: { findUnique: jest.fn(() => Promise.resolve(null)) },
    customerContract: {
      findFirst: jest.fn(() => Promise.resolve(options.contract ?? null)),
    },
    requestFlowStep: {
      findMany: jest.fn(() => Promise.resolve(options.steps ?? [])),
    },
    slaClock: {
      findUnique: jest.fn(() =>
        Promise.resolve(state.clock && { ...state.clock, request: request() }),
      ),
      upsert: jest.fn(({ create }: { create: Row }) => {
        state.clock ??= {
          accumulatedMs: 0n,
          warnedAt: null,
          breachedAt: null,
          escalationLevel: 0,
          dueFixed: null,
          terms: null,
          pausedAt: null,
          respondedAt: null,
          ...create,
        };
        return Promise.resolve(state.clock);
      }),
      update: jest.fn(({ data }: { data: Row }) => {
        state.clock = { ...state.clock, ...data };
        return Promise.resolve(state.clock);
      }),
    },
    request: {
      findUnique: jest.fn(() => Promise.resolve(request())),
      update: jest.fn(({ data }: { data: Row }) => {
        Object.assign(state.request, data);
        return Promise.resolve(state.request);
      }),
    },
  };
  const sla = new SlaService(prisma as never);
  const tx = prisma as never;
  return {
    state,
    prisma,
    sla,
    clock: () => state.clock as Row,
    submit: (at = MON_4) => sla.start(tx, request() as never, at),
    resubmit: (at: Date) => sla.resubmitted(tx, request() as never, at),
    land: (status: string, at: Date) =>
      sla.landedOn(tx, 'req-1', status as never, at),
    pause: (at: Date) => sla.pause(tx, 'req-1', at),
    resume: (at: Date) => sla.resume(tx, 'req-1', at),
    reopen: (at: Date) => sla.reopen(tx, 'req-1', at),
    stop: (at: Date) => sla.stop(tx, 'req-1', 'met', at),
    percent: (at: Date) =>
      sla.percentUsed(tx, { ...state.clock, request: request() } as never, at),
    overrun: () => sla.overrunMs(request() as never, state.clock as never, tx),
    paused: () =>
      sla.pausedBudget(request() as never, state.clock as never, tx),
  };
}

const wanting = (date: string, more: Parameters<typeof world>[0] = {}) =>
  world({ ...more, request: { neededByDate: day(date), ...more.request } });

describe('R1: due on the date the requester wants', () => {
  it('row 1: sent 4 Jan, wanted 15 Jan → due 15 Jan 17:30, running from submit', async () => {
    const w = wanting('2027-01-15');
    await w.submit();

    expect(w.clock()).toMatchObject({
      state: 'running',
      startedAt: MON_4,
      dueAt: DUE_15,
      dueFixed: true,
    });
    expect(w.state.request.dueAt).toEqual(DUE_15);
  });

  it('row 2: a date before the usual SLA is taken as given', async () => {
    const w = wanting('2027-01-06');
    await w.submit();

    expect(w.clock().dueAt).toEqual(bkk('2027-01-06T17:30'));
  });

  it('a type covered around the clock is due at 23:59 of that day', async () => {
    const w = wanting('2027-01-15', { type: { slaCoverage: 'H24X7' } });
    await w.submit();

    expect(w.clock().dueAt).toEqual(bkk('2027-01-15T23:59'));
  });

  it("closing time is the company's own, not a constant", async () => {
    const w = wanting('2027-01-15');
    w.state.calendar.workdayEndMinute = 16 * 60;
    await w.submit();

    expect(w.clock().dueAt).toEqual(bkk('2027-01-15T16:00'));
  });

  it('row 3: two days on hold do not move it', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.pause(bkk('2027-01-06T09:00'));
    expect(w.clock()).toMatchObject({ state: 'paused', dueAt: DUE_15 });
    await w.resume(bkk('2027-01-08T09:00'));

    expect(w.clock()).toMatchObject({
      state: 'running',
      dueAt: DUE_15,
      accumulatedMs: 16 * HOUR,
    });
    expect(w.state.request.dueAt).toEqual(DUE_15);
  });

  it('row 4: a hold offers no time left, since the date still comes', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.pause(bkk('2027-01-06T09:00'));

    await expect(w.paused()).resolves.toBeNull();
  });

  it('row 5: finished 15 Jan 17:00, checked on the 18th → on time', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.land('completed', bkk('2027-01-15T17:00'));
    expect(w.clock().state).toBe('met');

    await w.stop(bkk('2027-01-18T10:00'));
    expect(w.clock()).toMatchObject({ state: 'met', breachedAt: null });
  });

  it('finished after closing time of that day → late, by the working time since', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.land('completed', bkk('2027-01-18T10:30'));

    expect(w.clock().state).toBe('breached');
    await expect(w.overrun()).resolves.toBe(2 * HOUR);
  });

  it('a hold does not excuse finishing late', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.pause(bkk('2027-01-05T09:00'));
    await w.resume(bkk('2027-01-18T09:00'));
    await w.land('completed', bkk('2027-01-18T09:30'));

    expect(w.clock().state).toBe('breached');
  });

  it('row 7: a type with no SLA gets a clock from the date', async () => {
    const w = wanting('2027-01-15', { type: { slaHours: null } });
    await w.submit();

    expect(w.clock()).toMatchObject({ state: 'running', dueAt: DUE_15 });
  });

  it('a type with no SLA and no date has no clock', async () => {
    const w = world({ type: { slaHours: null } });
    await w.submit();

    expect(w.state.clock).toBeNull();
  });

  it('row 10: v2 — judged on reaching "approved", not when the requester confirms', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.land('approved', bkk('2027-01-15T16:00'));
    expect(w.clock().state).toBe('met');

    await w.stop(bkk('2027-01-25T09:00'));
    expect(w.clock().state).toBe('met');
  });

  it.each([
    ["the type's form", { type: { formSchema: FIXED } }],
    [
      'the first step of its v2 flow',
      { request: { flowVersionId: 'flow-1' }, steps: [{ formSchema: FIXED }] },
    ],
  ])(
    'row 15: FI05/FI06, known from %s, keep the SLA they had',
    async (_n, options) => {
      const dated = wanting('2027-01-10', options);
      const undated = world(options);
      await dated.submit();
      await undated.submit();

      expect(dated.clock()).toEqual(undated.clock());
      expect(dated.clock()).toMatchObject({
        dueFixed: false,
        dueAt: bkk('2027-01-11T09:00'),
      });
    },
  );

  it('row 20: a case is answered and finished by its severity, date or no date', async () => {
    const options = {
      request: { severity: 'high' },
      config: {
        hours: 40,
        coverage: 'H8X5',
        severityTargets: DEFAULT_SEVERITY_TARGETS,
      },
    };
    const dated = wanting('2027-01-15', options);
    const undated = world(options);
    await dated.submit();
    await undated.submit();

    expect(dated.clock()).toEqual(undated.clock());
    expect(dated.clock()).toMatchObject({
      dueFixed: false,
      dueAt: bkk('2027-01-07T09:00'),
      responseDueAt: bkk('2027-01-04T14:00'),
    });
  });

  it("row 20: so is one held to a contract's levels", async () => {
    const w = wanting('2027-01-15', {
      request: { severity: 'critical', refType: 'contract', refId: 'C-1' },
      contract: {
        terms: {
          serviceLevels: DEFAULT_SEVERITY_TARGETS,
          serviceCoverage: 'H24X7',
        },
      },
    });
    await w.submit();

    expect(w.clock()).toMatchObject({
      dueFixed: false,
      dueAt: bkk('2027-01-04T13:00'),
    });
  });

  it('row 21: a RECEIVE type counts from submit once it has a date', async () => {
    const w = wanting('2027-01-15', { type: { slaStartsAt: 'RECEIVE' } });
    await w.submit();

    expect(w.clock()).toMatchObject({ state: 'running', dueAt: DUE_15 });
  });

  it('% used is the working time gone between submit and the date, holds included', async () => {
    // Mon 4 Jan 09:00 → Fri 8 Jan 17:30 = 39.5 working hours
    const w = wanting('2027-01-08');
    await w.submit();
    await w.pause(bkk('2027-01-05T09:00'));

    await expect(w.percent(bkk('2027-01-08T17:30'))).resolves.toBe(100);
    await expect(w.percent(bkk('2027-01-06T09:00'))).resolves.toBeCloseTo(
      (16 / 39.5) * 100,
    );
  });

  it('% used falls back to plain time when no working time lies before the date', async () => {
    // Fri 8 Jan 18:00 for Sat 9 Jan 17:30: the office is shut throughout.
    const w = wanting('2027-01-09');
    await w.submit(bkk('2027-01-08T18:00'));

    await expect(w.percent(bkk('2027-01-09T05:45'))).resolves.toBeCloseTo(50);
  });
});

describe('R1 §3.1: finished work sent back keeps its date', () => {
  it('reopens with the same date and is judged on the real finish', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.land('completed', bkk('2027-01-14T10:00'));
    await w.reopen(bkk('2027-01-14T15:00'));
    expect(w.clock()).toMatchObject({ state: 'running', dueAt: DUE_15 });

    await w.land('completed', bkk('2027-01-18T09:00'));
    expect(w.clock().state).toBe('breached');
  });

  it("a checker's send-back resumes a judged clock", async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.land('completed', bkk('2027-01-14T10:00'));
    await w.resume(bkk('2027-01-14T15:00'));

    expect(w.clock()).toMatchObject({ state: 'running', dueAt: DUE_15 });
  });

  it('sent all the way back to the requester it is open again, not still met', async () => {
    const w = wanting('2027-01-15');
    await w.submit();
    await w.land('completed', bkk('2027-01-14T10:00'));
    await w.pause(bkk('2027-01-14T15:00'));

    expect(w.clock()).toMatchObject({ state: 'paused', dueAt: DUE_15 });
  });
});

describe('R1 §3.1: the date changed while the request was returned', () => {
  async function returned(w: ReturnType<typeof world>) {
    await w.submit();
    await w.pause(bkk('2027-01-05T09:00'));
    return w;
  }
  const again = bkk('2027-01-07T09:00');

  it('row 17: 15 → 20 Jan: due 20 Jan, warnings start over', async () => {
    const w = await returned(wanting('2027-01-15'));
    Object.assign(w.clock(), {
      warnedAt: MON_4,
      escalationLevel: 1,
      breachedAt: MON_4,
    });
    w.state.request.neededByDate = day('2027-01-20');
    await w.resubmit(again);

    expect(w.clock()).toMatchObject({
      state: 'running',
      dueAt: bkk('2027-01-20T17:30'),
      dueFixed: true,
      warnedAt: null,
      escalationLevel: 0,
      // history: it was late once
      breachedAt: MON_4,
    });
    expect(w.state.request.dueAt).toEqual(bkk('2027-01-20T17:30'));
  });

  it('brought forward: due sooner, and a warning already given is not repeated', async () => {
    const w = await returned(wanting('2027-01-15'));
    w.clock().warnedAt = MON_4;
    w.state.request.neededByDate = day('2027-01-11');
    await w.resubmit(again);

    expect(w.clock()).toMatchObject({
      dueAt: bkk('2027-01-11T17:30'),
      warnedAt: MON_4,
    });
  });

  it('row 19: sent again after its date with the date unchanged: still late', async () => {
    const w = await returned(wanting('2027-01-15'));
    await w.resubmit(bkk('2027-01-18T09:00'));
    expect(w.clock()).toMatchObject({ state: 'running', dueAt: DUE_15 });

    await w.land('completed', bkk('2027-01-18T10:00'));
    expect(w.clock().state).toBe('breached');
  });

  it('a date added where there was none', async () => {
    const w = await returned(world());
    w.state.request.neededByDate = day('2027-01-15');
    await w.resubmit(again);

    expect(w.clock()).toMatchObject({
      state: 'running',
      dueAt: DUE_15,
      dueFixed: true,
    });
  });

  it("the date removed: the type's hours less the 8 already used", async () => {
    const w = await returned(wanting('2027-01-15'));
    w.state.request.neededByDate = null;
    await w.resubmit(again);

    // 40 − 8 = 32 working hours from Thu 7 Jan 09:00
    expect(w.clock()).toMatchObject({
      state: 'running',
      dueFixed: false,
      accumulatedMs: 8 * HOUR,
      dueAt: bkk('2027-01-13T09:00'),
    });
  });

  it('the date removed from a RECEIVE type: it waits for acceptance again', async () => {
    const w = await returned(
      wanting('2027-01-15', { type: { slaStartsAt: 'RECEIVE' } }),
    );
    w.state.request.neededByDate = null;
    await w.resubmit(again);

    expect(w.clock()).toMatchObject({
      state: 'paused',
      dueFixed: false,
      accumulatedMs: 8 * HOUR,
    });
    expect(w.state.request.dueAt).toBeNull();

    await w.resume(bkk('2027-01-08T09:00'));
    expect(w.clock().dueAt).toEqual(bkk('2027-01-14T09:00'));
  });

  describe('a type with no SLA', () => {
    const none = { type: { slaHours: null } };

    it('date removed: the clock is cancelled, and closing does not judge it', async () => {
      const w = await returned(wanting('2027-01-15', none));
      w.state.request.neededByDate = null;
      await w.resubmit(again);
      expect(w.clock()).toMatchObject({ state: 'cancelled', dueFixed: false });
      expect(w.state.request.dueAt).toBeNull();

      await w.stop(bkk('2027-01-20T09:00'));
      expect(w.clock().state).toBe('cancelled');
    });

    it('date added: a clock is made then', async () => {
      const w = world(none);
      await w.submit();
      w.state.request.neededByDate = day('2027-01-15');
      await w.resubmit(again);

      expect(w.clock()).toMatchObject({ state: 'running', dueAt: DUE_15 });
    });

    it('removed and added again: runs to the new date', async () => {
      const w = await returned(wanting('2027-01-15', none));
      w.state.request.neededByDate = null;
      await w.resubmit(again);
      w.state.request.neededByDate = day('2027-01-20');
      await w.resubmit(bkk('2027-01-08T09:00'));

      expect(w.clock()).toMatchObject({
        state: 'running',
        dueFixed: true,
        dueAt: bkk('2027-01-20T17:30'),
      });
    });

    it('an SLA set on the type since does not reach it', async () => {
      const w = world(none);
      await w.submit();
      w.state.type.slaHours = 8;
      await w.resubmit(again);

      expect(w.state.clock).toBeNull();
    });
  });
});

describe('R2 (S3): the SLA of a running request is the one it was sent under', () => {
  it('editing the type changes neither its deadline, its share used nor its verdict', async () => {
    const w = world();
    await w.submit();
    Object.assign(w.state.type, {
      slaHours: 8,
      slaCoverage: 'H24X7',
      slaStartsAt: 'RECEIVE',
    });

    // 20 of 40 hours used
    await expect(w.percent(bkk('2027-01-06T14:00'))).resolves.toBe(50);
    await w.pause(bkk('2027-01-06T14:00'));
    await expect(w.paused()).resolves.toMatchObject({ budgetMs: 40 * HOUR });
    await w.resubmit(bkk('2027-01-07T09:00'));
    expect(w.clock().dueAt).toEqual(bkk('2027-01-11T14:00'));
    await w.stop(bkk('2027-01-11T14:00'));
    expect(w.clock().state).toBe('met');
  });

  it("neither do a case type's targets", async () => {
    const w = world({
      request: { severity: 'high' },
      config: {
        hours: 40,
        coverage: 'H8X5',
        severityTargets: DEFAULT_SEVERITY_TARGETS,
      },
    });
    await w.submit();
    w.state.config = null;

    await expect(w.percent(bkk('2027-01-05T14:00'))).resolves.toBe(50);
  });

  it('holidays stay live', async () => {
    const w = world();
    await w.submit();
    await w.pause(bkk('2027-01-04T10:00'));
    w.state.calendar.holidays = ['2027-01-05'];
    await w.resume(bkk('2027-01-04T10:00'));

    expect(w.clock().dueAt).toEqual(bkk('2027-01-12T09:00'));
  });
});

describe('R3 (G6): a type that is not a case follows its own screen', () => {
  it('ignores a config row left from when it was one', async () => {
    const w = world({
      config: { hours: 8, coverage: 'H24X7', severityTargets: null },
    });
    await w.submit();

    expect(w.clock().dueAt).toEqual(bkk('2027-01-11T09:00'));
  });
});

describe('R4, R5: where the clock runs', () => {
  it('G3: reaching the work from an approval starts a RECEIVE clock', async () => {
    const w = world({ type: { slaStartsAt: 'RECEIVE' } });
    await w.submit();
    await w.land('in_progress', bkk('2027-01-06T09:00'));

    expect(w.clock()).toMatchObject({
      state: 'running',
      dueAt: bkk('2027-01-13T09:00'),
    });
  });

  it('G4: back with the requester stops it', async () => {
    const w = world();
    await w.submit();
    await w.land('returned', bkk('2027-01-04T14:00'));

    expect(w.clock()).toMatchObject({
      state: 'paused',
      accumulatedMs: 4 * HOUR,
    });
  });

  it('G5: sent again, a SUBMIT type runs on at once', async () => {
    const w = world();
    await w.submit();
    await w.land('returned', bkk('2027-01-04T14:00'));
    await w.resubmit(bkk('2027-01-07T14:00'));

    expect(w.clock()).toMatchObject({
      state: 'running',
      dueAt: bkk('2027-01-14T09:00'),
    });
  });

  it('G5: so does a case', async () => {
    const w = world({
      request: { severity: 'high' },
      type: { slaStartsAt: 'RECEIVE' },
      config: {
        hours: 40,
        coverage: 'H8X5',
        severityTargets: DEFAULT_SEVERITY_TARGETS,
      },
    });
    await w.submit();
    await w.land('returned', bkk('2027-01-04T14:00'));
    await w.resubmit(bkk('2027-01-05T14:00'));

    expect(w.clock().state).toBe('running');
  });

  it('G5: a RECEIVE type still waits for acceptance', async () => {
    const w = world({ type: { slaStartsAt: 'RECEIVE' } });
    await w.submit();
    await w.resume(bkk('2027-01-04T10:00'));
    await w.land('returned', bkk('2027-01-04T14:00'));
    await w.resubmit(bkk('2027-01-05T14:00'));

    expect(w.clock().state).toBe('paused');
  });

  it('ข้อ 9: waiting for the requester in "approved" is not counted', async () => {
    const w = world();
    await w.submit();
    await w.land('approved', bkk('2027-01-06T14:00'));
    expect(w.clock()).toMatchObject({
      state: 'paused',
      accumulatedMs: 20 * HOUR,
    });

    await w.stop(bkk('2027-02-01T09:00'));
    expect(w.clock()).toMatchObject({
      state: 'met',
      accumulatedMs: 20 * HOUR,
    });
  });

  it.each(['pending_approval', 'submitted'])(
    'D7: %s keeps it running',
    async (status) => {
      const w = world();
      await w.submit();
      await w.land(status, bkk('2027-01-05T09:00'));

      expect(w.clock().state).toBe('running');
    },
  );
});

describe('R6 (ข้อ 11): an advance is judged when it is paid', () => {
  it('and neither clearing nor closing judges it again', async () => {
    const w = world();
    await w.submit();
    await w.sla.paid(w.prisma as never, 'req-1', bkk('2027-01-08T09:00'));
    expect(w.clock().state).toBe('met');

    await w.land('approved', bkk('2027-02-01T09:00'));
    await w.stop(bkk('2027-02-05T09:00'));
    expect(w.clock()).toMatchObject({
      state: 'met',
      accumulatedMs: 32 * HOUR,
    });
  });

  it('a verdict of late stays late', async () => {
    const w = world();
    await w.submit();
    const at = bkk('2027-01-12T09:00');
    await w.sla.paid(w.prisma as never, 'req-1', at);
    await w.stop(bkk('2027-02-05T09:00'));

    expect(w.clock()).toMatchObject({ state: 'breached', breachedAt: at });
  });
});

describe('retarget (CD-240) leaves a fixed deadline where it is', () => {
  it('and still sets the time to respond', async () => {
    const contract: Row = { terms: null };
    const w = wanting('2027-01-15', {
      request: { severity: 'high', refType: 'contract', refId: 'C-1' },
      contract,
    });
    await w.submit();
    contract.terms = {
      serviceLevels: DEFAULT_SEVERITY_TARGETS,
      serviceCoverage: null,
    };
    await w.sla.retarget(w.prisma as never, 'req-1', bkk('2027-01-04T10:00'));

    expect(w.clock()).toMatchObject({
      dueAt: DUE_15,
      startedAt: MON_4,
      responseDueAt: bkk('2027-01-04T14:00'),
    });
  });
});

/**
 * Row 6, row 9 and the gate: `slaRules`, `terms` and `dueFixed` null. Every write is
 * compared with the literal the code before 28 ธ.ค. 2569 produced.
 */
describe('a request from before keeps the clock it had', () => {
  const old = (more: Parameters<typeof world>[0] = {}) =>
    world({
      ...more,
      request: {
        slaRules: null,
        neededByDate: day('2027-01-15'),
        ...more.request,
      },
    });
  const writes = (w: ReturnType<typeof world>) =>
    (w.prisma.slaClock.update.mock.calls as unknown as [{ data: Row }][]).map(
      ([args]) => args.data,
    );

  it('start: no date, no terms, no dueFixed', async () => {
    const w = old();
    await w.submit();

    expect(w.prisma.slaClock.upsert).toHaveBeenCalledWith({
      where: { requestId: 'req-1' },
      update: {},
      create: {
        requestId: 'req-1',
        startedAt: MON_4,
        responseDueAt: null,
        dueAt: bkk('2027-01-11T09:00'),
        state: 'running',
      },
    });
  });

  it('a stale config row still decides, and the type is read live', async () => {
    const w = old({
      config: { hours: 8, coverage: 'H8X5', severityTargets: null },
    });
    await w.submit();
    expect(w.clock().dueAt).toEqual(bkk('2027-01-05T09:00'));

    w.state.config = null;
    w.state.type.slaHours = 16;
    await expect(w.percent(bkk('2027-01-05T09:00'))).resolves.toBe(50);
  });

  it('row 9: returned, given a date and sent again: nothing is written', async () => {
    const w = old();
    await w.submit();
    await w.pause(bkk('2027-01-05T09:00'));
    const before = { ...w.clock() };
    await w.resubmit(bkk('2027-01-07T09:00'));

    expect(w.clock()).toEqual(before);
  });

  it('pause, resume and stop write what they wrote', async () => {
    const w = old();
    await w.submit();
    await w.pause(bkk('2027-01-05T09:00'));
    await w.resume(bkk('2027-01-07T09:00'));
    await w.stop(bkk('2027-01-08T09:00'));

    expect(writes(w)).toEqual([
      {
        state: 'paused',
        pausedAt: bkk('2027-01-05T09:00'),
        accumulatedMs: 8 * HOUR,
      },
      {
        state: 'running',
        pausedAt: null,
        startedAt: bkk('2027-01-07T09:00'),
        dueAt: bkk('2027-01-13T09:00'),
      },
      { state: 'met', pausedAt: null, accumulatedMs: 16 * HOUR },
    ]);
  });

  it('a second stop judges again, as it always did', async () => {
    const w = old();
    await w.submit();
    await w.stop(bkk('2027-01-05T09:00'));
    await w.stop(bkk('2027-01-06T09:00'));

    expect(writes(w)).toHaveLength(2);
  });

  it.each(['returned', 'in_progress', 'completed', 'approved'])(
    'landing on %s writes nothing',
    async (status) => {
      const w = old({ type: { slaStartsAt: 'RECEIVE' } });
      await w.submit();
      await w.land(status, bkk('2027-01-05T09:00'));

      expect(writes(w)).toEqual([]);
    },
  );

  it('paying the advance writes nothing', async () => {
    const w = old();
    await w.submit();
    await w.sla.paid(w.prisma as never, 'req-1');

    expect(writes(w)).toEqual([]);
  });
});

describe("R7 (G7): an approval level's deadline", () => {
  const FRIDAY = bkk('2027-01-08T16:30');
  function levels(config: Row | null, coverage: SlaCoverage) {
    const w = world({ config });
    const findUnique = jest.fn(() =>
      Promise.resolve({ slaCoverage: coverage }),
    );
    Object.assign(w.prisma, { requestType: { findUnique } });
    return (followsType?: boolean, typeCode: string | null = 'IT') =>
      w.sla.dueAfter(
        w.prisma as never,
        'osd',
        typeCode,
        8,
        FRIDAY,
        followsType,
      );
  }

  it('counts the hours the type is covered in: Fri 16:30 + 8 h = Mon 16:30', async () => {
    await expect(levels(null, 'H8X5')()).resolves.toEqual(
      bkk('2027-01-11T16:30'),
    );
  });

  it('a config row still comes first', async () => {
    await expect(levels({ coverage: 'H24X7' }, 'H8X5')()).resolves.toEqual(
      bkk('2027-01-09T00:30'),
    );
  });

  it('around the clock for a case of no type, and for the older reading', async () => {
    const due = bkk('2027-01-09T00:30');
    await expect(levels(null, 'H8X5')(true, null)).resolves.toEqual(due);
    await expect(levels(null, 'H8X5')(false)).resolves.toEqual(due);
  });
});

describe('a date taken away after it was missed', () => {
  it.each(['SUBMIT', 'RECEIVE'])(
    'is not late any more while the type still leaves time (%s)',
    async (slaStartsAt) => {
      const w = wanting('2027-01-06', { type: { slaStartsAt } });
      await w.submit();
      await w.pause(bkk('2027-01-07T09:00'));
      w.state.clock = {
        ...w.state.clock,
        breachedAt: bkk('2027-01-06T17:31'),
      };
      w.state.request.neededByDate = null;
      await w.resubmit(bkk('2027-01-07T10:00'));

      expect(w.clock()).toMatchObject({ dueFixed: false, breachedAt: null });
      expect(slaStatusOf(w.clock() as never, bkk('2027-01-07T11:00'))).toBe(
        'on_track',
      );
    },
  );
});

describe('ข้อ 11: a voided payment is owed again', () => {
  it('runs on from the time used, and paying again judges it afresh', async () => {
    const w = world();
    await w.submit();
    await w.sla.paid(
      { ...w.prisma } as never,
      'req-1',
      bkk('2027-01-05T09:00'),
    );
    expect(w.clock().state).toBe('met');

    await w.sla.paymentVoided(
      { ...w.prisma } as never,
      'req-1',
      bkk('2027-01-06T09:00'),
    );
    expect(w.clock()).toMatchObject({ state: 'running', pausedAt: null });

    await w.sla.paid(
      { ...w.prisma } as never,
      'req-1',
      bkk('2027-02-01T09:00'),
    );
    expect(w.clock().state).toBe('breached');
  });

  it('leaves the clock of an old request alone', async () => {
    const w = world({ request: { slaRules: null } });
    await w.submit();
    const before = { ...w.clock() };
    await w.sla.paymentVoided({ ...w.prisma } as never, 'req-1');

    expect(w.clock()).toEqual(before);
  });
});
