import { SlaMonitorService } from './sla-monitor.service';

const AT = new Date('2026-09-28T10:00:00Z');

function overdueClock(
  overrides: Record<string, unknown> = {},
  level = 0,
  id = 'clock-1',
) {
  return {
    id,
    requestId: 'req-1',
    state: 'running',
    escalationLevel: level,
    dueAt: new Date('2026-09-28T09:00:00Z'),
    breachedAt: null,
    request: {
      id: 'req-1',
      companyId: 'company-osd',
      typeCode: 'IT',
      requestNo: 'OSD-IT-0012',
      requesterId: 'user-requester',
      receiverUserId: 'user-receiver',
      assigneeUserId: 'user-worker',
      requestType: { slaHours: 8 },
      approvalCases: [],
      ...overrides,
    },
  };
}

function monitorWith(options: {
  clocks?: unknown[][];
  near?: unknown[][];
  steps?: unknown[][];
  percent?: number | null;
  warnHours?: number[];
}) {
  const clocks = options.clocks ?? [[]];
  const near = options.near ?? [[]];
  const steps = options.steps ?? [[]];
  const notified: string[] = [];
  const warned: string[] = [];
  const overdue: [string, boolean][] = [];
  const clockWrites: Record<string, unknown>[] = [];
  const findMany = jest.fn((args: { where: { dueAt?: { gte?: Date } } }) =>
    Promise.resolve(
      // CD-67's response pass filters on `responseDueAt`, not `dueAt`: none here.
      !args.where.dueAt
        ? []
        : (('gte' in args.where.dueAt ? near.shift() : clocks.shift()) ?? []),
    ),
  );

  const monitor = new SlaMonitorService(
    {
      slaClock: {
        findMany,
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          clockWrites.push(data);
          return Promise.resolve({});
        }),
      },
      slaConfig: { findFirst: jest.fn(() => Promise.resolve(null)) },
      requestType: {
        findMany: jest.fn(() =>
          Promise.resolve(
            (options.warnHours ?? []).map((slaWarnHours) => ({ slaWarnHours })),
          ),
        ),
      },
      approvalStep: {
        findMany: jest.fn(() => Promise.resolve(steps.shift() ?? [])),
        update: jest.fn(() => Promise.resolve({})),
      },
      // the person's unit in the request's company
      userCompany: {
        findFirst: jest.fn(() => Promise.resolve({ orgUnitId: 'ou-1' })),
      },
      $transaction: jest.fn(() => Promise.resolve()),
    } as never,
    {
      slaBreached: jest.fn((userId: string) => {
        notified.push(userId);
        return Promise.resolve();
      }),
      slaWarning: jest.fn((userId: string) => {
        warned.push(userId);
        return Promise.resolve();
      }),
      approvalOverdue: jest.fn(
        (userId: string, _c: string, _l: unknown, escalated: boolean) => {
          overdue.push([userId, escalated]);
          return Promise.resolve();
        },
      ),
    } as never,
    { emit: jest.fn(() => Promise.resolve()) } as never,
    { get: jest.fn(() => 0) } as never,
    {
      percentUsed: jest.fn(() => Promise.resolve(options.percent ?? 110)),
      dueAfter: jest.fn(
        (_p: unknown, _c: string, _t: unknown, hours: number, from: Date) =>
          Promise.resolve(new Date(from.getTime() + hours * 3_600_000)),
      ),
    } as never,
    {
      approverCandidatesOf: jest.fn((level: { up: number }) =>
        Promise.resolve([`user-head-${level.up}`]),
      ),
    } as never,
  );

  return { monitor, notified, warned, overdue, clockWrites, findMany };
}

describe('SUP-02: escalation reaches whoever is holding the work up', () => {
  it('tells the holder, the requester and the team head at the first tier', async () => {
    const { monitor, notified } = monitorWith({ clocks: [[overdueClock()]] });

    await monitor.sweep(AT);

    expect(notified).toEqual(['user-worker', 'user-requester', 'user-head-1']);
  });

  it('includes the candidates of the approval step it is waiting on, not the next one', async () => {
    const { monitor, notified } = monitorWith({
      clocks: [
        [
          overdueClock({
            approvalCases: [
              {
                currentStep: 1,
                steps: [
                  {
                    stepNo: 1,
                    candidateUserIds: ['user-a', 'user-b'],
                    approverUserId: 'user-a',
                  },
                  {
                    stepNo: 2,
                    candidateUserIds: ['user-next'],
                    approverUserId: 'user-next',
                  },
                ],
              },
            ],
          }),
        ],
      ],
    });

    await monitor.sweep(AT);

    expect(notified).toContain('user-a');
    expect(notified).toContain('user-b');
    expect(notified).not.toContain('user-next');
  });

  it('climbs one more head at 150% and records the tier, keeping the clock running', async () => {
    const { monitor, notified, clockWrites } = monitorWith({
      clocks: [[overdueClock({}, 1)]],
      percent: 160,
    });

    await monitor.sweep(AT);

    expect(notified).toContain('user-head-2');
    expect(notified).not.toContain('user-head-1');
    expect(clockWrites[0]).toMatchObject({ escalationLevel: 2 });
    expect(clockWrites[0]).not.toHaveProperty('state');
  });

  it('does not repeat a tier already fired', async () => {
    const { monitor, notified } = monitorWith({
      clocks: [[overdueClock({}, 1)]],
      percent: 120,
    });

    await monitor.sweep(AT);

    expect(notified).toEqual([]);
  });

  it('keeps paging past a full batch instead of stopping at 200', async () => {
    const full = Array.from({ length: 200 }, (_, index) =>
      overdueClock({}, 0, `clock-${index}`),
    );
    const { monitor, findMany } = monitorWith({
      clocks: [full, [overdueClock()]],
    });

    const result = await monitor.sweep(AT);

    expect(result.breached).toBe(201);
    expect(findMany.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('warns whoever holds the work before the deadline', async () => {
    const { monitor, warned } = monitorWith({ near: [[overdueClock()]] });

    await monitor.sweep(AT);

    expect(warned).toEqual(['user-worker']);
  });
});

describe('SLA warning lead time per request type (rule table 15 Dec 2026)', () => {
  type NearWhere = {
    OR: { state: string; dueFixed?: boolean }[];
    warnedAt: null;
    dueAt: { gte: Date; lt: Date };
    request: { requestType: { slaWarnHours: number | null } };
  };
  const nearQueries = (findMany: jest.Mock): NearWhere[] =>
    (findMany.mock.calls as [{ where: Partial<NearWhere> }][])
      .map(([args]) => args.where)
      .filter((where): where is NearWhere => 'lt' in (where.dueAt ?? {}))
      .filter((where) => 'gte' in where.dueAt);
  const hoursAhead = (where: NearWhere) =>
    (where.dueAt.lt.getTime() - AT.getTime()) / 3_600_000;

  it('rows 1-2: a type with no setting is warned 4 hours ahead, not earlier', async () => {
    const { monitor, findMany } = monitorWith({});

    await monitor.sweep(AT);

    const [query] = nearQueries(findMany);
    expect(hoursAhead(query)).toBe(4);
    expect(query.request.requestType.slaWarnHours).toBeNull();
  });

  it('row 2: a type set to 8 hours is warned 8 hours ahead, and only that type', async () => {
    const { monitor, findMany } = monitorWith({ warnHours: [8] });

    await monitor.sweep(AT);

    const queries = nearQueries(findMany);
    expect(queries.map(hoursAhead)).toEqual([4, 8]);
    expect(queries.map((q) => q.request.requestType.slaWarnHours)).toEqual([
      null,
      8,
    ]);
  });

  it('rows 3 and 5: a clock already warned is never asked for again', async () => {
    const { monitor, findMany } = monitorWith({ warnHours: [8] });

    await monitor.sweep(AT);

    for (const query of nearQueries(findMany)) {
      expect(query.warnedAt).toBeNull();
    }
  });

  it('rows 4, 6, 8: a running clock is warned, a paused one only when its deadline is fixed; met and cancelled never', async () => {
    const { monitor, findMany } = monitorWith({ warnHours: [8] });

    await monitor.sweep(AT);

    for (const query of nearQueries(findMany)) {
      expect(query.OR).toEqual([
        { state: 'running' },
        { state: 'paused', dueFixed: true },
      ]);
    }
  });

  it('row 7: a deadline already passed gets no warning, only the breach path', async () => {
    const { monitor, findMany } = monitorWith({});

    await monitor.sweep(AT);

    expect(nearQueries(findMany)[0].dueAt.gte).toEqual(AT);
  });

  it('row 9: with no clock in the window nobody is told', async () => {
    const { monitor, warned } = monitorWith({ warnHours: [8] });

    const result = await monitor.sweep(AT);

    expect(warned).toEqual([]);
    expect(result.warned).toBe(0);
  });

  it('row 10: a lead time longer than the SLA warns on the first sweep after the clock starts', async () => {
    const { monitor, warned, clockWrites } = monitorWith({
      warnHours: [168],
      near: [[], [overdueClock({ requestType: { slaHours: 8 } })]],
    });

    await monitor.sweep(AT);

    expect(warned).toEqual(['user-worker']);
    expect(clockWrites).toContainEqual({ warnedAt: AT });
  });

  it('row 11: the lead time is read on every sweep, so a new value reaches open requests', async () => {
    const lead = [8];
    const { monitor, findMany } = monitorWith({ warnHours: lead });

    await monitor.sweep(AT);
    lead[0] = 24;
    await monitor.sweep(AT);

    expect(nearQueries(findMany).map(hoursAhead)).toEqual([4, 8, 4, 24]);
  });
});

describe('SUP-02: an approval step past its own deadline', () => {
  function overdueStep(level: number, dueAt: Date) {
    return {
      id: 'step-1',
      escalationLevel: level,
      dueAt,
      slaHours: 8,
      candidateUserIds: ['user-a'],
      approverUserId: 'user-a',
      case: {
        id: 'case-1',
        companyId: 'company-osd',
        subjectType: 'request:IT',
        requestId: 'req-1',
        request: { requestNo: 'OSD-IT-0012' },
      },
    };
  }

  it('reminds the candidates once it is past due', async () => {
    const { monitor, overdue } = monitorWith({
      steps: [[overdueStep(0, new Date('2026-09-28T09:00:00Z'))]],
    });

    await monitor.sweep(AT);

    expect(overdue).toEqual([['user-a', false]]);
  });

  it("tells the candidate's head once half the budget again has passed", async () => {
    const { monitor, overdue } = monitorWith({
      steps: [[overdueStep(1, new Date('2026-09-28T01:00:00Z'))]],
    });

    await monitor.sweep(AT);

    expect(overdue).toEqual([
      ['user-a', false],
      ['user-head-1', true],
    ]);
  });
});

/** The sweep against rows it really filters, so a clock marked by one pass is gone from the next. */
describe('R8 (ข้อ 2, 28 ธ.ค. 2569): warned at 75%, and the head of a team queue', () => {
  const DUE = new Date('2026-09-28T12:20:00Z');

  interface Stored {
    id: string;
    requestId: string;
    state: string;
    dueAt: Date;
    dueFixed: boolean | null;
    warnedAt: Date | null;
    breachedAt: Date | null;
    escalationLevel: number;
    used: number;
    request: Record<string, unknown> & { slaRules: number | null };
  }

  function clockRow(
    overrides: Partial<Stored> = {},
    request: Record<string, unknown> = {},
  ): Stored {
    const id = overrides.id ?? 'clock-1';
    return {
      id,
      requestId: `req-${id}`,
      state: 'running',
      dueAt: DUE,
      dueFixed: false,
      warnedAt: null,
      breachedAt: null,
      escalationLevel: 0,
      used: 80,
      ...overrides,
      request: {
        id: `req-${id}`,
        companyId: 'osd',
        typeCode: 'IT',
        requestNo: 'OSD-IT-0012',
        requesterId: 'user-requester',
        receiverUserId: null,
        assigneeUserId: 'user-worker',
        receiverOrgUnitId: 'ou-team',
        slaRules: 2,
        requestType: { slaWarnHours: null },
        approvalCases: [],
        ...request,
      },
    };
  }

  interface Where {
    OR?: { state: string; dueFixed?: boolean }[];
    dueAt?: { gte?: Date; lt?: Date };
    warnedAt?: null;
    id?: { gt: string };
    request?: {
      slaRules?: null | { gte: number };
      requestType?: { slaWarnHours: number | null };
    };
  }

  function matches(where: Where, clock: Stored): boolean {
    const { slaRules } = clock.request;
    const wanted = where.request?.slaRules;
    return (
      where.OR!.some(
        (any) =>
          any.state === clock.state &&
          (any.dueFixed === undefined || any.dueFixed === clock.dueFixed),
      ) &&
      (!where.dueAt?.gte || clock.dueAt >= where.dueAt.gte) &&
      (!where.dueAt?.lt || clock.dueAt < where.dueAt.lt) &&
      (where.warnedAt !== null || clock.warnedAt === null) &&
      (!where.id || clock.id > where.id.gt) &&
      (!where.request?.requestType ||
        (clock.request.requestType as { slaWarnHours: number | null })
          .slaWarnHours === where.request.requestType.slaWarnHours) &&
      (wanted === undefined ||
        (wanted === null
          ? slaRules === null
          : slaRules !== null && slaRules >= wanted.gte))
    );
  }

  function sweeping(rows: Stored[], leads: number[] = []) {
    const warned: [string, unknown][] = [];
    const breached: string[] = [];
    const calendarOf = jest.fn(() => Promise.resolve({}));
    const monitor = new SlaMonitorService(
      {
        slaClock: {
          findMany: jest.fn(({ where, take }: { where: Where; take: number }) =>
            Promise.resolve(
              where.dueAt
                ? rows
                    .filter((row) => matches(where, row))
                    .sort((a, b) => (a.id < b.id ? -1 : 1))
                    .slice(0, take)
                : [],
            ),
          ),
          update: jest.fn(
            (args: { where: { requestId: string }; data: Partial<Stored> }) => {
              const row = rows.find(
                (one) => one.requestId === args.where.requestId,
              );
              return Promise.resolve(Object.assign(row!, args.data));
            },
          ),
        },
        slaConfig: { findFirst: jest.fn(() => Promise.resolve(null)) },
        requestType: {
          findMany: jest.fn(() =>
            Promise.resolve(leads.map((slaWarnHours) => ({ slaWarnHours }))),
          ),
        },
        approvalStep: { findMany: jest.fn(() => Promise.resolve([])) },
        userCompany: {
          findFirst: jest.fn(() => Promise.resolve({ orgUnitId: 'ou-worker' })),
        },
        $transaction: jest.fn(() => Promise.resolve()),
      } as never,
      {
        slaWarning: jest.fn(
          (userId: string, _c, _id, _no, deadline: unknown) => {
            warned.push([userId, deadline]);
            return Promise.resolve();
          },
        ),
        slaBreached: jest.fn((userId: string) => {
          breached.push(userId);
          return Promise.resolve();
        }),
      } as never,
      { emit: jest.fn(() => Promise.resolve()) } as never,
      { get: jest.fn(() => 0) } as never,
      {
        calendarOf,
        percentUsed: jest.fn((_p: unknown, clock: Stored) =>
          Promise.resolve(clock.used),
        ),
      } as never,
      {
        approverCandidatesOf: jest.fn(
          ({ up }: { up: number }, { orgUnitId }: { orgUnitId: string }) =>
            Promise.resolve([`head-${up}-of-${orgUnitId}`]),
        ),
      } as never,
    );
    return { monitor, warned, breached, calendarOf };
  }

  it('warns the holder once 75% is used, with the deadline it speaks of', async () => {
    const { monitor, warned } = sweeping([clockRow({ used: 75 })]);

    expect((await monitor.sweep(AT)).warned).toBe(1);
    expect(warned).toEqual([['user-worker', { dueAt: DUE, at: AT }]]);

    await monitor.sweep(AT);
    expect(warned).toHaveLength(1);
  });

  it('says nothing at 74%, however few hours are left', async () => {
    const { monitor, warned } = sweeping([clockRow({ used: 74 })]);

    await monitor.sweep(AT);

    expect(warned).toEqual([]);
  });

  it('a type with its own lead time is warned by that, not by the share', async () => {
    const own = { requestType: { slaWarnHours: 1 } };
    const { monitor, warned } = sweeping([clockRow({ used: 99 }, own)], [1]);

    await monitor.sweep(AT);
    expect(warned).toEqual([]);

    await monitor.sweep(new Date(DUE.getTime() - 30 * 60_000));
    expect(warned).toHaveLength(1);
  });

  it('an older request is warned 4 hours ahead whatever share is used', async () => {
    const { monitor, warned } = sweeping([
      clockRow({ id: 'a', used: 10, dueFixed: null }, { slaRules: null }),
      clockRow(
        {
          id: 'b',
          used: 99,
          dueFixed: null,
          dueAt: new Date('2026-09-28T14:01:00Z'),
        },
        { slaRules: null },
      ),
    ]);

    await monitor.sweep(AT);

    expect(warned).toHaveLength(1);
  });

  it('row 4: a fixed deadline is warned about and breached while on hold', async () => {
    const row = clockRow({ state: 'paused', dueFixed: true });
    const { monitor, warned, breached } = sweeping([row]);

    await monitor.sweep(AT);
    expect(warned).toHaveLength(1);

    await monitor.sweep(new Date('2026-09-28T13:00:00Z'));
    expect(breached).toEqual([
      'user-worker',
      'user-requester',
      'head-1-of-ou-worker',
    ]);
    expect(row).toMatchObject({ state: 'paused', escalationLevel: 1 });
  });

  it('a counted clock on hold is neither', async () => {
    const { monitor, warned, breached } = sweeping([
      clockRow({ state: 'paused' }),
    ]);

    await monitor.sweep(AT);
    await monitor.sweep(new Date('2026-09-28T13:00:00Z'));

    expect([...warned, ...breached]).toEqual([]);
  });

  it('S2: in a team queue the head of the team is warned, then told of the breach', async () => {
    const queue = { assigneeUserId: null };
    const row = clockRow({}, queue);
    const { monitor, warned, breached } = sweeping([row]);

    await monitor.sweep(AT);
    expect(warned.map(([userId]) => userId)).toEqual(['head-1-of-ou-team']);

    row.used = 160;
    await monitor.sweep(new Date('2026-09-28T13:00:00Z'));
    expect(breached).toEqual([
      'user-requester',
      'head-1-of-ou-team',
      'head-2-of-ou-team',
    ]);
  });

  it('S2: an older request in a queue still tells its requester alone', async () => {
    const { monitor, breached } = sweeping([
      clockRow({ dueFixed: null }, { assigneeUserId: null, slaRules: null }),
    ]);

    await monitor.sweep(new Date('2026-09-28T13:00:00Z'));

    expect(breached).toEqual(['user-requester']);
  });

  it('goes over every clock past the first 200, warned or not', async () => {
    const rows = Array.from({ length: 450 }, (_, index) =>
      clockRow({
        id: `clock-${String(index).padStart(3, '0')}`,
        used: index % 2 ? 80 : 10,
      }),
    );
    const { monitor, warned, calendarOf } = sweeping(rows);

    expect((await monitor.sweep(AT)).warned).toBe(225);
    expect(warned).toHaveLength(225);
    // one company, one calendar read
    expect(calendarOf).toHaveBeenCalledTimes(1);
  });
});
