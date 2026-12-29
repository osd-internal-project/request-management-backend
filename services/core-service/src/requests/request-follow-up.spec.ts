import { AppError } from '@request-management/share';
import { RequestFollowUpService } from './request-follow-up.service';

const OSD = 'company-osd';
const REQUESTER = 'user-requester';
const RECEIVER = 'user-receiver';
const WORKER = 'user-worker';
const HEAD = 'user-head';
const UPPER_HEAD = 'user-upper-head';

/** A moment on the Bangkok clock. 4 January 2027 is a Monday. */
const bkk = (at: string) => new Date(`${at.replace(' ', 'T')}:00+07:00`);
const minutes = (at: Date, by: number) => new Date(at.getTime() + by * 60_000);

type Row = Record<string, unknown> & { id: string; status: string };
type Event = {
  requestId: string;
  type: string;
  toStatus?: string;
  data?: Record<string, unknown>;
  createdAt: Date;
};

const request = (overrides: Record<string, unknown> = {}): Row => ({
  id: 'req-1',
  companyId: OSD,
  requestNo: 'OSD-IT-0001',
  typeCode: 'IT',
  status: 'submitted',
  slaRules: 2,
  requesterId: REQUESTER,
  receiverUserId: RECEIVER,
  assigneeUserId: null,
  receiverOrgUnitId: 'team-it',
  stepHolderUserId: null,
  handoverAt: null,
  handoverByUserId: null,
  holdUntil: null,
  completedAt: null,
  flowVersionId: null,
  currentStepCode: null,
  requestType: { name: 'ขอใช้ระบบ' },
  flowVersion: null,
  slaClock: { responseDueAt: null },
  ...overrides,
});

const entered = (
  toStatus: string,
  at: Date,
  more: Partial<Event> = {},
): Event => ({
  requestId: 'req-1',
  type: `request.${toStatus}`,
  toStatus,
  createdAt: at,
  ...more,
});

interface World {
  rows: Row[];
  events?: Event[];
  holidays?: string[];
  inactive?: string[];
  /** Heads from the nearest unit up, for every unit. */
  heads?: string[];
  disabledRules?: string[];
  steps?: Record<string, unknown>[];
  hasMatrix?: boolean;
  /** What `closeUnanswered` answers, or throws. */
  close?: () => Promise<boolean>;
  /** The query's own filter on `slaRules` left out: only the code's gate stands. */
  ignoreGate?: boolean;
}

function matches(row: Row, where: Record<string, unknown>, ignoreGate = false) {
  return Object.entries(where).every(([column, want]) => {
    if (column === 'slaRules' && ignoreGate) return true;
    const value = row[column];
    if (want === null || typeof want !== 'object') return value === want;
    const filter = want as {
      in?: unknown[];
      gte?: number;
      lte?: Date;
      gt?: string;
    };
    if (filter.in) return filter.in.includes(value);
    if (value === null || value === undefined) return false;
    if (filter.gte) return (value as number) >= filter.gte;
    if (filter.lte) return (value as Date) <= filter.lte;
    if (filter.gt) return (value as string) > filter.gt;
    throw new Error(`filter not modelled: ${column}`);
  });
}

function followUp(world: World) {
  const reminders: { requestId: string; kind: string; since: Date }[] = [];
  const sent: {
    event: string;
    request: string;
    to: string[];
    values: Record<string, string>;
  }[] = [];
  const order: string[] = [];
  const closed: string[] = [];
  const heads = world.heads ?? [HEAD, UPPER_HEAD];

  const findMany = jest.fn(
    ({ where, take }: { where: Record<string, unknown>; take: number }) =>
      Promise.resolve(
        [...world.rows]
          .sort((a, b) => a.id.localeCompare(b.id))
          .filter((row) => matches(row, where, world.ignoreGate))
          .slice(0, take),
      ),
  );
  const prisma = {
    company: { findMany: jest.fn(() => Promise.resolve([{ id: OSD }])) },
    holidayCalendar: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          workdayStartMinute: 510,
          workdayEndMinute: 1050,
          breakStartMinute: 720,
          breakEndMinute: 780,
          workingWeekdays: [1, 2, 3, 4, 5],
          holidays: world.holidays ?? [],
        }),
      ),
    },
    request: { findMany },
    requestEvent: {
      findMany: jest.fn(
        ({ where }: { where: { requestId: { in: string[] } } }) =>
          Promise.resolve(
            (world.events ?? [])
              .filter((event) => where.requestId.in.includes(event.requestId))
              .map((event) => ({ toStatus: null, data: null, ...event })),
          ),
      ),
    },
    requestReminder: {
      findMany: jest.fn(() => Promise.resolve([...reminders])),
      createMany: jest.fn(
        ({ data: [row] }: { data: [(typeof reminders)[number]] }) => {
          const known = reminders.some(
            (old) =>
              old.requestId === row.requestId &&
              old.kind === row.kind &&
              old.since.getTime() === row.since.getTime(),
          );
          if (!known) {
            reminders.push(row);
            order.push(`claim ${row.kind}`);
          }
          return Promise.resolve({ count: known ? 0 : 1 });
        },
      ),
    },
    user: {
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in
            .filter((id) => !world.inactive?.includes(id))
            .map((id) => ({ id })),
        ),
      ),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve({ displayName: `ชื่อ ${where.id}` }),
      ),
    },
    userCompany: {
      findFirst: jest.fn(() => Promise.resolve({ orgUnitId: 'unit-person' })),
    },
    orgUnit: {
      findUnique: jest.fn(() => Promise.resolve({ name: 'ฝ่ายไอที' })),
    },
  };
  const closeUnanswered = jest.fn(async (id: string) => {
    const done = await (world.close ?? (() => Promise.resolve(true)))();
    if (done) {
      closed.push(id);
      const row = world.rows.find((candidate) => candidate.id === id);
      if (row) row.status = 'closed';
    }
    return done;
  });
  const requestReminder = jest.fn(
    (
      event: string,
      { id }: { id: string },
      to: string[],
      values: Record<string, string>,
    ) => {
      sent.push({ event, request: id, to, values });
      order.push(`send ${event}`);
      return Promise.resolve();
    },
  );
  const service = new RequestFollowUpService(
    prisma as never,
    { closeUnanswered } as never,
    {
      load: jest.fn(() =>
        Promise.resolve({
          schemaVersion: 2,
          steps: world.steps ?? [],
          transitions: [
            {
              fromStepCode: 'WORK',
              toStepCode: 'DONE',
              sortOrder: 1,
              condition: null,
              backward: false,
            },
          ],
        }),
      ),
    } as never,
    {
      hasPublishedMatrix: jest.fn(() =>
        Promise.resolve(world.hasMatrix ?? false),
      ),
    } as never,
    { requestReminder } as never,
    {
      across: jest.fn((code: string) =>
        Promise.resolve({
          of: () => ({ enabled: !world.disabledRules?.includes(code) }),
        }),
      ),
    } as never,
    {
      // `supervisor` semantics: from level `up`, the first head who is not the person.
      approverCandidatesOf: jest.fn(
        ({ up }: { up: number }, { requesterId }: { requesterId: string }) => {
          const head = heads.slice(up - 1).find((id) => id !== requesterId);
          return Promise.resolve(head ? [head] : []);
        },
      ),
    } as never,
    { get: jest.fn(() => 0) } as never,
  );
  const warn = jest
    .spyOn(service['logger'], 'warn')
    .mockImplementation(() => undefined);
  jest.spyOn(service['logger'], 'log').mockImplementation(() => undefined);

  return { service, sent, closed, reminders, order, warn, findMany, prisma };
}

/** Sweeps one minute before `due`, at it, and an hour after; answers what each sent. */
async function around(world: World, due: Date) {
  const run = followUp(world);
  const events: string[][] = [];
  for (const at of [minutes(due, -1), due, minutes(due, 60)]) {
    const from = run.sent.length;
    await run.service.sweep(at);
    events.push(run.sent.slice(from).map(({ event }) => event));
  }
  return { ...run, events };
}

describe('ข้อ 1: nobody pressed รับเรื่อง for 4 working hours', () => {
  // 09:00–12:00 is three hours; lunch does not count; the fourth ends at 14:00.
  const events = [entered('submitted', bkk('2027-01-04 09:00'))];

  it('tells the head of the receiving team at 14:00, once', async () => {
    const run = await around(
      { rows: [request()], events },
      bkk('2027-01-04 14:00'),
    );

    expect(run.events).toEqual([[], ['request.receive_overdue'], []]);
    expect(run.sent[0]).toMatchObject({
      to: [HEAD],
      values: { hours: '4', waiting_for: `ชื่อ ${RECEIVER}` },
    });
  });

  it('names the team when it waits in a queue', async () => {
    const run = followUp({
      rows: [request({ receiverUserId: null })],
      events,
    });
    await run.service.sweep(bkk('2027-01-04 14:00'));

    expect(run.sent[0].values.waiting_for).toBe('ฝ่ายไอที');
  });

  it('goes to the receiver’s own head when no team was named', async () => {
    const run = followUp({
      rows: [request({ receiverOrgUnitId: null, receiverUserId: HEAD })],
      events,
    });
    await run.service.sweep(bkk('2027-01-04 14:00'));

    expect(run.sent[0].to).toEqual([UPPER_HEAD]);
  });

  it('leaves a case to its response clock', async () => {
    const run = followUp({
      rows: [request({ slaClock: { responseDueAt: bkk('2027-01-04 10:00') } })],
      events,
    });
    await run.service.sweep(bkk('2027-01-08 09:00'));

    expect(run.sent).toEqual([]);
  });

  it.each([
    ['a change of receiver', { type: 'RECEIVER_CHANGED' }],
    ['the head giving it to somebody', { type: 'TRANSFERRED' }],
    ['a resubmit', { type: 'request.submitted', toStatus: 'submitted' }],
    [
      'approval before the work',
      { type: 'request.review.approve', toStatus: 'submitted' },
    ],
    [
      'a v2 step waiting for a receiver',
      { type: 'request.step.entered', data: { scope: 'submitted' } },
    ],
  ])('starts over after %s', async (_name, event) => {
    const run = await around(
      {
        rows: [request()],
        events: [
          ...events,
          { requestId: 'req-1', createdAt: bkk('2027-01-04 13:30'), ...event },
        ],
      },
      // 13:30–17:30 is exactly four hours: told when the next day opens.
      bkk('2027-01-05 08:30'),
    );

    expect(run.events).toEqual([[], ['request.receive_overdue'], []]);
  });
});

describe('ข้อ 5: a hand-over not accepted for 2 working hours', () => {
  const pending = {
    status: 'in_progress',
    // Old requests too: only the hand-over itself decides.
    slaRules: null,
    assigneeUserId: WORKER,
    handoverAt: bkk('2027-01-04 11:00'),
    handoverByUserId: 'user-presser',
  };

  it.each(['in_progress', 'on_hold'])(
    'tells the new person’s head and whoever pressed, from %s',
    async (status) => {
      const run = await around(
        { rows: [request({ ...pending, status })] },
        // An hour before lunch and one after.
        bkk('2027-01-04 14:00'),
      );

      expect(run.events).toEqual([[], ['request.handover_overdue'], []]);
      expect(run.sent[0]).toMatchObject({
        to: [HEAD, 'user-presser'],
        values: { hours: '2', waiting_for: `ชื่อ ${WORKER}` },
      });
    },
  );

  it('tells a head who pressed it themselves once', async () => {
    const run = followUp({
      rows: [request({ ...pending, handoverByUserId: HEAD })],
    });
    await run.service.sweep(bkk('2027-01-04 14:00'));

    expect(run.sent.map(({ to }) => to)).toEqual([[HEAD]]);
  });

  it('starts over when the head hands it to somebody else', async () => {
    const row = request(pending);
    const run = followUp({ rows: [row] });
    await run.service.sweep(bkk('2027-01-04 14:00'));
    row.handoverAt = bkk('2027-01-04 15:00');
    await run.service.sweep(bkk('2027-01-04 16:59'));
    expect(run.sent).toHaveLength(1);

    await run.service.sweep(bkk('2027-01-04 17:00'));
    expect(run.sent).toHaveLength(2);
  });
});

describe('ข้อ 6: the วันติดตาม of a hold', () => {
  const held = {
    status: 'on_hold',
    slaRules: null,
    assigneeUserId: WORKER,
    holdUntil: new Date('2027-01-06T00:00:00Z'),
  };
  const events = [
    entered('on_hold', bkk('2027-01-04 10:00'), {
      type: 'request.held',
      data: { reason: 'รอ vendor' },
    }),
  ];

  it('tells the holder when work starts that day', async () => {
    const run = await around(
      { rows: [request(held)], events },
      bkk('2027-01-06 08:30'),
    );

    expect(run.events).toEqual([[], ['request.hold_due'], []]);
    expect(run.sent[0]).toMatchObject({
      to: [WORKER],
      values: { follow_up_date: '6/1/2570', reason: ' (เหตุผล: รอ vendor)' },
    });
  });

  it('tells the holder’s head two working days later', async () => {
    const world = { rows: [request(held)], events };
    const run = followUp(world);
    await run.service.sweep(bkk('2027-01-06 08:30'));
    await run.service.sweep(bkk('2027-01-08 08:29'));
    expect(run.sent).toHaveLength(1);

    await run.service.sweep(bkk('2027-01-08 08:30'));
    await run.service.sweep(bkk('2027-01-11 08:30'));
    expect(run.sent.slice(1)).toEqual([
      expect.objectContaining({ event: 'request.hold_overdue', to: [HEAD] }),
    ]);
  });

  it('waits for the next working day when the date is a day off', async () => {
    const run = await around(
      { rows: [request(held)], events, holidays: ['2027-01-06'] },
      bkk('2027-01-07 08:30'),
    );

    expect(run.events).toEqual([[], ['request.hold_due'], []]);
  });

  it('tells the head instead when the holder has left', async () => {
    const run = followUp({
      rows: [request(held)],
      events,
      inactive: [WORKER],
    });
    await run.service.sweep(bkk('2027-01-06 08:30'));

    expect(run.sent[0].to).toEqual([HEAD]);
  });

  it('starts over for a second hold with the same date', async () => {
    const world = { rows: [request(held)], events: [...events] };
    const run = followUp(world);
    await run.service.sweep(bkk('2027-01-06 08:30'));
    world.events.push(
      entered('on_hold', bkk('2027-01-06 10:00'), { type: 'request.held' }),
    );
    await run.service.sweep(bkk('2027-01-06 10:05'));

    expect(run.sent.map(({ event }) => event)).toEqual([
      'request.hold_due',
      'request.hold_due',
    ]);
  });

  it('says nothing about a hold with no date (from before the rule)', async () => {
    const run = followUp({
      rows: [request({ ...held, holdUntil: null })],
      events,
    });
    await run.service.sweep(bkk('2027-06-01 08:30'));

    expect(run.sent).toEqual([]);
  });
});

describe('ข้อ 8: returned, and its requester has not fixed it', () => {
  const returned = { status: 'returned', assigneeUserId: WORKER };
  const events = [
    entered('returned', bkk('2027-01-04 10:00'), {
      data: { reasonCode: 'INCOMPLETE', note: 'ขาดใบเสนอราคา' },
    }),
  ];

  it('tells the requester after 2 working days', async () => {
    const run = await around(
      { rows: [request(returned)], events },
      bkk('2027-01-06 10:00'),
    );

    expect(run.events).toEqual([[], ['request.returned_reminder'], []]);
    expect(run.sent[0]).toMatchObject({
      to: [REQUESTER],
      values: { days: '2', reason: ' (เหตุผล: ขาดใบเสนอราคา)' },
    });
  });

  it('after 7 tells the requester and the receiving side, whose head may cancel', async () => {
    const run = followUp({ rows: [request(returned)], events });
    await run.service.sweep(bkk('2027-01-06 10:00'));
    await run.service.sweep(bkk('2027-01-13 09:59'));
    expect(run.sent).toHaveLength(1);

    await run.service.sweep(bkk('2027-01-13 10:00'));
    await run.service.sweep(bkk('2027-02-13 10:00'));
    expect(run.sent.slice(1)).toEqual([
      expect.objectContaining({
        event: 'request.returned_reminder',
        to: [REQUESTER],
      }),
      expect.objectContaining({
        event: 'request.returned_stale',
        to: [WORKER, HEAD],
      }),
    ]);
  });

  it('sends only the latest to one first seen after both, and never goes back', async () => {
    const run = followUp({ rows: [request(returned)], events });
    await run.service.sweep(bkk('2027-01-20 10:00'));

    expect(run.reminders.map(({ kind }) => kind)).toEqual(['returned_7d']);
    // Were the calendar edited so that only day 2 counts as reached again:
    await run.service.sweep(bkk('2027-01-07 10:00'));
    expect(run.reminders).toHaveLength(1);
  });

  it('starts over when it is returned again', async () => {
    const world = { rows: [request(returned)], events: [...events] };
    const run = followUp(world);
    await run.service.sweep(bkk('2027-01-06 10:00'));
    world.events.push(
      entered('submitted', bkk('2027-01-06 11:00')),
      entered('returned', bkk('2027-01-06 14:00')),
    );
    await run.service.sweep(bkk('2027-01-08 13:59'));
    expect(run.sent).toHaveLength(1);

    await run.service.sweep(bkk('2027-01-08 14:00'));
    expect(run.sent).toHaveLength(2);
  });

  it('reads a v2 draft step entered again as the return', async () => {
    const run = await around(
      {
        rows: [request(returned)],
        events: [
          {
            requestId: 'req-1',
            type: 'request.step.entered',
            data: { scope: 'draft' },
            createdAt: bkk('2027-01-04 10:00'),
          },
        ],
      },
      bkk('2027-01-06 10:00'),
    );

    expect(run.events[1]).toEqual(['request.returned_reminder']);
  });
});

describe('ข้อ 3: finished work its requester does not close', () => {
  const done = {
    status: 'completed',
    assigneeUserId: WORKER,
    completedAt: bkk('2027-01-04 10:00'),
  };
  const events = [
    entered('completed', bkk('2027-01-04 10:00')),
    entered('completed', bkk('2027-01-04 10:00'), { type: 'request.accepted' }),
  ];

  it.each([
    ['1', '2027-01-05 10:00'],
    ['3', '2027-01-07 10:00'],
  ])('reminds the requester after %s working day(s)', async (days, due) => {
    const run = followUp({ rows: [request(done)], events });
    await run.service.sweep(minutes(bkk(due), -1));
    const before = run.sent.length;
    await run.service.sweep(bkk(due));
    await run.service.sweep(minutes(bkk(due), 60));

    expect(run.sent.slice(before)).toEqual([
      expect.objectContaining({
        event: 'request.confirm_reminder',
        to: [REQUESTER],
        values: {
          days,
          auto_close: ' (ครบ 5 วันทำการแล้วไม่ปิด ระบบจะปิดให้)',
        },
      }),
    ]);
    expect(run.closed).toEqual([]);
  });

  it.each([
    ['completed', events],
    [
      'approved',
      [
        entered('approved', bkk('2027-01-04 10:00'), {
          type: 'request.review.approve',
        }),
      ],
    ],
  ])('the system closes a %s one on day 5', async (status, entries) => {
    const run = followUp({
      rows: [request({ ...done, status })],
      events: entries,
    });
    await run.service.sweep(bkk('2027-01-11 09:59'));
    expect(run.closed).toEqual([]);

    await run.service.sweep(bkk('2027-01-11 10:00'));
    await run.service.sweep(bkk('2027-01-11 11:00'));
    expect(run.closed).toEqual(['req-1']);
  });

  it('a holiday inside the window moves every day after it', async () => {
    const run = followUp({
      rows: [request(done)],
      events,
      holidays: ['2027-01-06'],
    });
    await run.service.sweep(bkk('2027-01-11 10:00'));
    expect(run.closed).toEqual([]);

    await run.service.sweep(bkk('2027-01-12 10:00'));
    expect(run.closed).toEqual(['req-1']);
  });

  it('counts afresh after the requester sent the work back', async () => {
    const run = followUp({
      rows: [request(done)],
      events: [
        ...events,
        entered('in_progress', bkk('2027-01-08 10:00'), {
          type: 'request.reopened',
        }),
        entered('completed', bkk('2027-01-08 15:00'), {
          type: 'request.accepted',
        }),
      ],
    });
    await run.service.sweep(bkk('2027-01-11 10:00'));

    expect([run.sent, run.closed]).toEqual([[], []]);
  });

  it('leaves work whose check never opened alone', async () => {
    const run = followUp({
      rows: [request(done)],
      events: [events[0]],
      hasMatrix: true,
    });
    await run.service.sweep(bkk('2027-02-01 10:00'));

    expect([run.sent, run.closed]).toEqual([[], []]);
  });

  describe('on a v2 flow', () => {
    const v2 = {
      status: 'approved',
      assigneeUserId: WORKER,
      completedAt: bkk('2027-01-04 10:00'),
      flowVersionId: 'fv-1',
      flowVersion: { schemaVersion: 2 },
      currentStepCode: 'DONE',
    };
    const stepEntered = [
      {
        requestId: 'req-1',
        type: 'request.step.entered',
        data: { step: 'DONE', scope: 'approved' },
        createdAt: bkk('2027-01-04 10:00'),
      },
    ];
    const step = (more: Record<string, unknown> = {}) => ({
      code: 'DONE',
      name: 'ปิดรายการ',
      sortOrder: 9,
      scopeStatus: 'approved',
      formSchema: null,
      requiredDocs: [],
      ...more,
    });

    it('closes a last step that asks for nothing', async () => {
      const run = followUp({
        rows: [request(v2)],
        events: stepEntered,
        steps: [step()],
      });
      await run.service.sweep(bkk('2027-01-11 10:00'));

      expect(run.closed).toEqual(['req-1']);
    });

    it.each([
      [
        'a required document',
        {
          requiredDocs: [{ code: 'RECEIPT', name: 'ใบเสร็จ', required: true }],
        },
      ],
      [
        'a required answer',
        {
          formSchema: {
            type: 'object',
            required: ['result'],
            properties: { result: { type: 'string', title: 'ผล' } },
          },
        },
      ],
    ])('only reminds when it needs %s', async (_name, needs) => {
      const run = followUp({
        rows: [request(v2)],
        events: stepEntered,
        steps: [step(needs)],
      });
      await run.service.sweep(bkk('2027-01-05 10:00'));
      await run.service.sweep(bkk('2027-01-07 10:00'));
      await run.service.sweep(bkk('2027-03-01 10:00'));

      expect(run.closed).toEqual([]);
      expect(run.sent.map(({ values }) => values)).toEqual([
        { days: '1', auto_close: '' },
        { days: '3', auto_close: '' },
      ]);
    });

    it('says nothing on an approved step that is not the last', async () => {
      const run = followUp({
        rows: [request({ ...v2, currentStepCode: 'WORK' })],
        events: stepEntered,
        steps: [step({ code: 'WORK' }), step()],
      });
      await run.service.sweep(bkk('2027-02-01 10:00'));

      expect([run.sent, run.closed]).toEqual([[], []]);
    });

    it('reminds the stand-in the step was handed to', async () => {
      const run = followUp({
        rows: [request({ ...v2, stepHolderUserId: 'user-standin' })],
        events: stepEntered,
        steps: [step()],
      });
      await run.service.sweep(bkk('2027-01-05 10:00'));

      expect(run.sent[0].to).toEqual(['user-standin']);
    });
  });

  it('a module still holding the request is asked again every sweep and logged once', async () => {
    const close = jest.fn(() =>
      Promise.reject(new AppError('CONFLICT', 'ใบเบิกยังไม่ปิด')),
    );
    const run = followUp({ rows: [request(done)], events, close });
    await run.service.sweep(bkk('2027-01-11 10:00'));
    await run.service.sweep(bkk('2027-01-11 10:05'));

    expect(close).toHaveBeenCalledTimes(2);
    expect(run.warn).toHaveBeenCalledTimes(1);
    // The last reminder it missed goes out, promising nothing.
    expect(run.sent.map(({ values }) => values)).toEqual([
      { days: '3', auto_close: '' },
    ]);
  });

  it('says nothing about one that moved while it was being closed', async () => {
    const run = followUp({
      rows: [request(done)],
      events,
      close: () => Promise.resolve(false),
    });
    await expect(run.service.sweep(bkk('2027-01-11 10:00'))).resolves.toEqual({
      reminded: 0,
      closed: 0,
    });
    expect(run.sent).toEqual([]);
  });
});

describe('requests from before 28 ธ.ค. 2569', () => {
  const STATUSES = [
    'draft',
    'submitted',
    'pending_approval',
    'returned',
    'in_progress',
    'on_hold',
    'completed',
    'approved',
    'rejected',
    'closed',
    'cancelled',
  ];

  it.each([
    ['through the query', false],
    ['even if the query let them through', true],
  ])(
    'a sweep over old ones in every status sends and closes nothing, %s',
    async (_name, ignoreGate) => {
      const long = bkk('2026-01-05 09:00');
      const rows = STATUSES.flatMap((status) =>
        [null, 1].map((slaRules) =>
          request({
            id: `${status}-${slaRules}`,
            status,
            slaRules,
            assigneeUserId: WORKER,
            completedAt: long,
          }),
        ),
      );
      const run = followUp({
        rows,
        events: rows.map((row) =>
          entered(row.status, long, { requestId: row.id }),
        ),
        ignoreGate,
      });

      await expect(run.service.sweep(bkk('2027-06-01 10:00'))).resolves.toEqual(
        { reminded: 0, closed: 0 },
      );
      expect([run.sent, run.closed, run.reminders]).toEqual([[], [], []]);
    },
  );
});

describe('the sweep itself', () => {
  const events = [entered('submitted', bkk('2027-01-04 09:00'))];
  const LATE = bkk('2027-01-04 15:00');

  it('records the reminder before sending it', async () => {
    const run = followUp({ rows: [request()], events });
    await run.service.sweep(LATE);

    expect(run.order).toEqual([
      'claim unreceived_4h',
      'send request.receive_overdue',
    ]);
  });

  it('two pods sweeping at once send once', async () => {
    const run = followUp({ rows: [request()], events });
    await Promise.all([run.service.sweep(LATE), run.service.sweep(LATE)]);

    expect(run.sent).toHaveLength(1);
  });

  it('climbs past a head who has left', async () => {
    const run = followUp({ rows: [request()], events, inactive: [HEAD] });
    await run.service.sweep(LATE);

    expect(run.sent[0].to).toEqual([UPPER_HEAD]);
  });

  it('with nobody to tell, logs once and moves on', async () => {
    const run = followUp({ rows: [request()], events, heads: [] });
    await run.service.sweep(LATE);
    await run.service.sweep(minutes(LATE, 5));

    expect(run.sent).toEqual([]);
    expect(run.warn).toHaveBeenCalledTimes(1);
  });

  it('one request failing does not stop the rest, and is tried again', async () => {
    const rows = ['req-1', 'req-2'].map((id) => request({ id }));
    const run = followUp({
      rows,
      events: rows.map(({ id }) => ({ ...events[0], requestId: id })),
    });
    run.prisma.user.findMany.mockRejectedValueOnce(new Error('db blip'));
    await run.service.sweep(LATE);
    expect(run.sent.map((notice) => notice.request)).toEqual(['req-2']);

    await run.service.sweep(minutes(LATE, 5));
    expect(run.sent.map((notice) => notice.request)).toEqual([
      'req-2',
      'req-1',
    ]);
  });

  it('pages through more than one batch', async () => {
    const rows = Array.from({ length: 450 }, (_, index) =>
      request({ id: `req-${String(index).padStart(4, '0')}` }),
    );
    const run = followUp({
      rows,
      events: rows.map(({ id }) => ({ ...events[0], requestId: id })),
    });
    await run.service.sweep(LATE);

    expect(new Set(run.sent.map((notice) => notice.request)).size).toBe(450);
  });

  it('a rule the company switched off sends nothing', async () => {
    const run = followUp({
      rows: [request()],
      events,
      disabledRules: ['request.unreceived'],
    });
    await run.service.sweep(LATE);

    expect([run.sent, run.reminders]).toEqual([[], []]);
  });

  it('starts no timer at interval 0 (external-service, tests)', () => {
    const timer = jest.spyOn(global, 'setInterval');
    followUp({ rows: [] }).service.onModuleInit();

    expect(timer).not.toHaveBeenCalled();
    timer.mockRestore();
  });
});
