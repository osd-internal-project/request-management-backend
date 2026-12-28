import { Prisma } from '@prisma/client';
import { AppError } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { followUpDate } from './request-hold';
import { RequestsService } from './requests.service';
import type { RequestWithType } from './request.repository';

/**
 * User decisions 28 ธ.ค. 2569: work handed on mid-way is accepted before
 * anybody works on it (R10), a hold names the day it is followed up (R11), and
 * the moves write only what they read (R14).
 *
 * The database here holds one row and honours the `where` of every write, so
 * two people pressing at once end as they would on the real one.
 */

const OSD = 'company-osd';
const TEAM = 'ou-it';
const SALES = 'ou-sales';
const REQUESTER = 'u-requester';
const A = 'u-a';
const B = 'u-b';
const C = 'u-c';
const HEAD = 'u-head';
const LATER = '2099-01-15';

const person = (userId: string, led: string[] = []): Principal =>
  ({
    userId,
    activeCompanyId: OSD,
    username: userId,
    displayName: `คุณ ${userId}`,
    ledUnitIds: led,
    memberUnitIds: [],
    permissions: ['request.read', 'request.work', 'request.transfer'],
  }) as unknown as Principal;

const a = person(A);
const b = person(B);
const c = person(C);
const requester = person(REQUESTER);
const head = person(HEAD, [TEAM]);

const FLOWS = {
  'no flow': {},
  v1: {
    flowVersionId: 'fv-1',
    flowVersion: { schemaVersion: 1 },
    currentStepCode: 'WORK',
  },
  v2: {
    flowVersionId: 'fv-2',
    flowVersion: { schemaVersion: 2 },
    currentStepCode: 'WORK',
  },
} as const;
type FlowKind = keyof typeof FLOWS;

/** One forward exit, WORK → NEXT, both worked by the team. */
const FLOW = (schemaVersion: number) => ({
  id: 'fv',
  version: 1,
  schemaVersion,
  steps: ['WORK', 'NEXT'].map((code, index) => ({
    code,
    name: code,
    sortOrder: index + 1,
    formSchema: null,
    assigneeRule: null,
    subRequestTypes: [],
    requiresApproval: false,
    scopeStatus: 'in_progress',
  })),
  transitions: [
    {
      fromStepCode: 'WORK',
      toStepCode: 'NEXT',
      sortOrder: 1,
      condition: null,
      backward: false,
    },
  ],
});

type Row = Record<string, unknown>;

function working(kind: FlowKind, overrides: Row = {}): Row {
  return {
    id: 'req-1',
    requestNo: 'REQ-OSD-IT-26120001',
    companyId: OSD,
    typeCode: 'IT',
    status: 'in_progress',
    requesterId: REQUESTER,
    receiverUserId: A,
    assigneeUserId: A,
    stepHolderUserId: null,
    requesterOrgUnitId: SALES,
    receiverOrgUnitId: TEAM,
    handoverAt: null,
    handoverFromUserId: null,
    handoverByUserId: null,
    holdUntil: null,
    formData: {},
    stepFormData: {},
    receiverFormData: null,
    parentRequestId: null,
    requestType: {
      name: 'งานไอที',
      receiverUserId: null,
      receiveMode: 'POOL',
      approvalPolicy: {},
    },
    attachments: [],
    ...FLOWS[kind],
    ...overrides,
  };
}

interface Setup {
  /** People no longer active in the company. */
  left?: string[];
  /** The receiving team the open hand-over replaced. */
  teamBefore?: { orgUnitId: string | null };
  subs?: Row[];
  /** Sub-requests that came with the open hand-over. */
  cameAlong?: string[];
  assertRoutable?: jest.Mock;
}

function world(start: Row, setup: Setup = {}) {
  const row = { ...start };
  const subs = (setup.subs ?? []).map((sub) => ({ ...sub }));
  const events: { requestId: string; type: string; data?: Row }[] = [];
  const all = [row, ...subs];
  let writes = 0;

  const matching = (where: Row) =>
    all.find((candidate) =>
      Object.entries(where).every(
        ([key, value]) => value === undefined || candidate[key] === value,
      ),
    );
  const prisma = {
    request: {
      update: jest.fn(({ where, data }: { where: Row; data: Row }) => {
        const found = matching(where);
        if (!found) {
          return Promise.reject(
            new Prisma.PrismaClientKnownRequestError('gone', {
              code: 'P2025',
              clientVersion: 'x',
            }),
          );
        }
        writes += 1;
        return Promise.resolve({ ...Object.assign(found, data) });
      }),
      updateMany: jest.fn(({ where, data }: { where: Row; data: Row }) => {
        const found = matching(where);
        if (!found) return Promise.resolve({ count: 0 });
        writes += 1;
        Object.assign(found, data);
        return Promise.resolve({ count: 1 });
      }),
      findUniqueOrThrow: jest.fn(() => Promise.resolve({ ...row })),
    },
    requestEvent: { findFirst: jest.fn(() => Promise.resolve(null)) },
    approvalCase: { update: jest.fn(() => Promise.resolve({})) },
  };
  const active = (id: string) => !(setup.left ?? []).includes(id);
  const sla = {
    resume: jest.fn(() => Promise.resolve()),
    pause: jest.fn(() => Promise.resolve()),
    stop: jest.fn(() => Promise.resolve()),
    markResponded: jest.fn(() => Promise.resolve()),
  };
  const notifications = {
    requestHandedOver: jest.fn(() => Promise.resolve()),
    handOverDeclined: jest.fn(() => Promise.resolve()),
    requestCancelled: jest.fn(() => Promise.resolve()),
    subRequestMoved: jest.fn(() => Promise.resolve()),
  };
  const flows = {
    load: jest.fn((id: string) => Promise.resolve(FLOW(id === 'fv-2' ? 2 : 1))),
    move: jest.fn(() => Promise.resolve()),
    moveV2: jest.fn(() => Promise.resolve(null)),
    announceV2: jest.fn(() => Promise.resolve()),
    leave: jest.fn(() => Promise.resolve()),
  };
  const approvals = {
    hasPublishedMatrix: jest.fn(() => Promise.resolve(false)),
    assertRoutable: setup.assertRoutable ?? jest.fn(() => Promise.resolve()),
  };

  const service = new RequestsService(
    {
      findWithType: jest.fn(() => Promise.resolve({ ...row })),
      findDetail: jest.fn(() => Promise.resolve({ ...row, events: [] })),
      findReceiver: jest.fn((id: string) =>
        Promise.resolve(active(id) ? { id } : null),
      ),
      isTeamMember: jest.fn((_c: string, team: string, id: string) =>
        Promise.resolve(team === TEAM && [A, B, C, HEAD].includes(id)),
      ),
      activeManagerOf: jest.fn(() => Promise.resolve(HEAD)),
      maySeeWorkThrough: jest.fn(() => Promise.resolve(true)),
      findOpenDescendants: jest.fn(() =>
        Promise.resolve(subs.map((sub) => ({ ...sub }))),
      ),
      teamBeforeHandOver: jest.fn(() =>
        Promise.resolve(setup.teamBefore ?? null),
      ),
      subRequestIdsMovedWith: jest.fn(() =>
        Promise.resolve(setup.cameAlong ?? []),
      ),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      unitOfMember: jest.fn((id: string) => Promise.resolve(`unit-of-${id}`)),
      findAssignable: jest.fn((id: string) => Promise.resolve({ id })),
    } as never,
    {} as never,
    approvals as never,
    sla as never,
    notifications as never,
    { emit: jest.fn(() => Promise.resolve()) } as never,
    { record: jest.fn(() => Promise.resolve()) } as never,
    {
      execute: jest.fn((work: (client: unknown) => unknown) => work(prisma)),
    } as never,
    flows as never,
  );
  jest.spyOn(service as never, 'recordEvent').mockImplementation(((
    _: unknown,
    entry: (typeof events)[number],
  ) => {
    events.push(entry);
    return Promise.resolve({ id: `event-${events.length}` });
  }) as never);

  return {
    service,
    row,
    subs,
    events,
    sla,
    notifications,
    flows,
    approvals,
    writes: () => writes,
    typesOf: (id = 'req-1') =>
      events.filter((e) => e.requestId === id).map((e) => e.type),
  };
}

async function refused(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

const pendingOn = (kind: FlowKind, overrides: Row = {}): Row =>
  working(kind, {
    assigneeUserId: B,
    handoverAt: new Date('2026-12-28T04:00:00.000Z'),
    handoverFromUserId: A,
    handoverByUserId: A,
    ...overrides,
  });

const KINDS = Object.keys(FLOWS) as FlowKind[];
const CASES = KINDS.flatMap((kind) =>
  (['in_progress', 'on_hold'] as const).map(
    (status) => [kind, status] as const,
  ),
);
const NONE = {
  handoverAt: null,
  handoverFromUserId: null,
  handoverByUserId: null,
};

describe('handing work on waits for the new person (R10)', () => {
  it.each(CASES)('%s, %s: assign, then accept', async (kind, status) => {
    const holdUntil = status === 'on_hold' ? new Date(LATER) : null;
    const w = world(working(kind, { status, holdUntil }));

    await w.service.assign('req-1', { assignee_user_id: B }, a);
    expect(w.row).toMatchObject({
      status,
      assigneeUserId: B,
      receiverUserId: A,
      handoverAt: expect.any(Date) as Date,
      handoverFromUserId: A,
      handoverByUserId: A,
      holdUntil,
    });

    w.sla.resume.mockClear();
    w.sla.markResponded.mockClear();
    await w.service.receive('req-1', b);

    expect(w.row).toMatchObject({
      status,
      assigneeUserId: B,
      receiverUserId: A,
      holdUntil,
      ...NONE,
    });
    expect(w.events[1]).toMatchObject({
      type: 'HANDOVER_ACCEPTED',
      data: { from: A, to: B },
    });
    // Accepting settles who, not where or how long: no step, no clock.
    expect(w.flows.move).not.toHaveBeenCalled();
    expect(w.flows.moveV2).not.toHaveBeenCalled();
    expect(w.sla.resume).not.toHaveBeenCalled();
    expect(w.sla.markResponded).not.toHaveBeenCalled();
  });

  it.each(CASES)('%s, %s: transfer, then decline', async (kind, status) => {
    const w = world(working(kind, { status }));

    await w.service.transfer('req-1', { assignee_user_id: B }, head);
    expect(w.row).toMatchObject({
      status,
      assigneeUserId: B,
      handoverFromUserId: A,
      handoverByUserId: HEAD,
    });

    await w.service.decline('req-1', { reason: ' ลา ' }, b);

    // Back with A, who does not press anything again.
    expect(w.row).toMatchObject({ status, assigneeUserId: A, ...NONE });
    expect(w.events[1]).toMatchObject({
      type: 'HANDOVER_DECLINED',
      data: { from: B, to: A, reason: 'ลา' },
    });
    expect(w.notifications.handOverDeclined).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'req-1' }),
      { holderUserId: A, handedOnByUserId: HEAD },
      expect.objectContaining({ userId: B }),
      'ลา',
    );
  });

  it.each(CASES)(
    '%s, %s: moved again before it was accepted, a decline still finds the last real holder',
    async (kind, status) => {
      const w = world(working(kind, { status }));
      await w.service.assign('req-1', { assignee_user_id: B }, a);
      await w.service.transfer('req-1', { assignee_user_id: C }, head);

      expect(w.row).toMatchObject({
        assigneeUserId: C,
        handoverFromUserId: A,
        handoverByUserId: HEAD,
      });
      // B is out of it, C has to answer.
      expect((await refused(w.service.receive('req-1', b))).code).toBe(
        'FORBIDDEN',
      );
      await w.service.decline('req-1', { reason: 'ไม่ว่าง' }, c);
      expect(w.row.assigneeUserId).toBe(A);
    },
  );

  it('before the first รับเรื่อง nothing changes: receiving it is the acceptance', async () => {
    const w = world(
      working('no flow', { status: 'submitted', assigneeUserId: null }),
    );

    await w.service.assign('req-1', { assignee_user_id: B }, a);

    expect(w.row).toMatchObject({
      receiverUserId: B,
      assigneeUserId: B,
      handoverAt: null,
    });
    expect(
      (await refused(w.service.decline('req-1', { reason: 'x' }, b))).code,
    ).toBe('REQ_STATE_INVALID');
  });

  it('a head who takes it themselves holds it at once', async () => {
    const w = world(pendingOn('no flow'));

    await w.service.transfer('req-1', { assignee_user_id: HEAD }, head);

    expect(w.row).toMatchObject({ assigneeUserId: HEAD, ...NONE });
  });

  describe('declining', () => {
    it('goes to whoever pressed when the previous holder has left', async () => {
      const w = world(pendingOn('no flow', { handoverByUserId: HEAD }), {
        left: [A],
      });
      await w.service.decline('req-1', { reason: 'x' }, b);
      expect(w.row).toMatchObject({ assigneeUserId: HEAD, ...NONE });
    });

    it('goes to whoever pressed when nobody held it', async () => {
      const w = world(
        pendingOn('no flow', {
          handoverFromUserId: null,
          handoverByUserId: HEAD,
        }),
      );
      await w.service.decline('req-1', { reason: 'x' }, b);
      expect(w.row.assigneeUserId).toBe(HEAD);
    });

    it('given back to the person it came from, their no goes to whoever pressed', async () => {
      const w = world(pendingOn('no flow'));
      await w.service.transfer('req-1', { assignee_user_id: A }, head);
      expect(w.row).toMatchObject({ assigneeUserId: A, handoverFromUserId: A });

      await w.service.decline('req-1', { reason: 'x' }, a);
      expect(w.row.assigneeUserId).toBe(HEAD);
    });

    it('is refused, and changes nothing, when both have left', async () => {
      const w = world(pendingOn('no flow'), { left: [A] });
      const error = await refused(
        w.service.decline('req-1', { reason: 'x' }, b),
      );
      expect(error.code).toBe('REQ_STATE_INVALID');
      expect(w.writes()).toBe(0);
    });

    it('needs a reason', async () => {
      const w = world(pendingOn('no flow'));
      const error = await refused(
        w.service.decline('req-1', { reason: '  ' }, b),
      );
      expect(error.details[0]).toMatchObject({ field: 'reason' });
      expect(w.writes()).toBe(0);
    });

    it("is the new person's alone", async () => {
      const w = world(pendingOn('no flow'));
      for (const who of [a, head, requester]) {
        expect(
          (await refused(w.service.decline('req-1', { reason: 'x' }, who)))
            .code,
        ).toBe('FORBIDDEN');
      }
    });

    it('gives the receiving team back too', async () => {
      const w = world(pendingOn('no flow', { receiverOrgUnitId: SALES }), {
        teamBefore: { orgUnitId: TEAM },
      });
      await w.service.decline('req-1', { reason: 'x' }, b);
      expect(w.row.receiverOrgUnitId).toBe(TEAM);
      expect(w.events[0].data).toMatchObject({
        org_unit_from: SALES,
        org_unit_to: TEAM,
      });
    });
  });

  describe('while it waits', () => {
    const doings: [string, (s: RequestsService, who: Principal) => unknown][] =
      [
        ['complete', (s, who) => s.complete('req-1', who, 'Bearer t')],
        [
          'hold',
          (s, who) =>
            s.hold('req-1', { reason: 'x', follow_up_date: LATER }, who),
        ],
        ['resume', (s, who) => s.resume('req-1', {}, who)],
        [
          'advance',
          (s, who) => s.advance('req-1', { to_step: 'NEXT' }, who, 'Bearer t'),
        ],
        ['assign', (s, who) => s.assign('req-1', { assignee_user_id: C }, who)],
        [
          'return',
          (s, who) => s.returnToRequester('req-1', { note: 'x' }, who),
        ],
        [
          'the work form',
          (s, who) => s.saveReceiverForm('req-1', { data: {} }, who),
        ],
        [
          'the step form',
          (s, who) => s.saveStepForm('req-1', { data: {} }, who),
        ],
        [
          'the work files',
          (s, who) => s.requireWorkEditable('req-1', who, 'แนบเอกสารผลงาน'),
        ],
      ];
    const blocked = doings.flatMap(([name, run]) =>
      CASES.map(([kind, status]) => [name, kind, status, run] as const),
    );

    it.each(blocked)(
      '%s is nobody’s to do: %s, %s',
      async (_name, kind, status, run) => {
        // Parked work refuses some of these before the person is asked.
        const codes =
          status === 'on_hold'
            ? ['FORBIDDEN', 'REQ_STATE_INVALID', 'REQ_STEP_INVALID']
            : ['FORBIDDEN'];
        const w = world(pendingOn(kind, { status }));
        for (const who of [a, b]) {
          const error = await refused(run(w.service, who) as Promise<unknown>);
          expect(codes).toContain(error.code);
        }
        expect(w.writes()).toBe(0);
        expect(w.events).toHaveLength(0);
      },
    );

    it('the new person cannot raise a sub-request; the requester still can', async () => {
      const w = world(pendingOn('no flow'));
      const asked = w.service as unknown as {
        requireParentFor(id: string, who: Principal): Promise<unknown>;
        visibleTo: () => Promise<boolean>;
      };
      asked.visibleTo = () => Promise.resolve(true);
      expect((await refused(asked.requireParentFor('req-1', b))).code).toBe(
        'FORBIDDEN',
      );
      await expect(
        asked.requireParentFor('req-1', requester),
      ).resolves.toBeDefined();
    });

    it.each(['in_progress', 'on_hold'])(
      'the requester may cancel it, %s, and nothing is left waiting',
      async (status) => {
        const w = world(
          pendingOn('no flow', { status, holdUntil: new Date(LATER) }),
        );
        await w.service.cancel('req-1', { reason: 'ไม่ใช้แล้ว' }, requester);
        expect(w.row).toMatchObject({
          status: 'cancelled',
          holdUntil: null,
          ...NONE,
        });
      },
    );

    it('the head may send it back to the requester, and nothing is left waiting', async () => {
      const w = world(pendingOn('no flow'));
      await w.service.returnToRequester(
        'req-1',
        { note: 'ข้อมูลไม่ครบ' },
        head,
      );
      expect(w.row).toMatchObject({ status: 'returned', ...NONE });
    });
  });

  it('works again once accepted', async () => {
    const w = world(pendingOn('no flow'));
    await w.service.receive('req-1', b);
    await w.service.complete('req-1', b, 'Bearer t');
    expect(w.row.status).toBe('completed');
  });
});

describe('two people pressing at once (R14)', () => {
  /** `second` acts on the row as it stood before `first` changed it. */
  async function race(
    start: Row,
    first: (s: RequestsService) => Promise<unknown>,
    second: (s: RequestsService) => Promise<unknown>,
  ) {
    const w = world(start);
    const asRead = { ...w.row };
    await first(w.service);
    const settled = { ...w.row };
    const repo = (
      w.service as unknown as { requests: { findWithType: jest.Mock } }
    ).requests;
    repo.findWithType.mockResolvedValue(asRead);
    const error = await refused(second(w.service));
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('คำขอนี้เปลี่ยนไปแล้ว — โหลดหน้าใหม่');
    expect(w.row).toEqual(settled);
    return w;
  }

  const assignToB = (s: RequestsService) =>
    s.assign('req-1', { assignee_user_id: B }, a);
  const receive = (s: RequestsService) => s.receive('req-1', b);
  const decline = (s: RequestsService) =>
    s.decline('req-1', { reason: 'x' }, b);
  const toC = (s: RequestsService) =>
    s.transfer('req-1', { assignee_user_id: C }, head);

  it.each([
    ['accept', receive, 'decline', decline],
    ['decline', decline, 'accept', receive],
    ['accept', receive, 'the head moving it', toC],
    ['the head moving it', toC, 'accept', receive],
    ['the head moving it', toC, 'decline', decline],
    ['decline', decline, 'the head moving it', toC],
  ])('%s wins over %s', async (_first, first, _second, second) => {
    for (const kind of KINDS) await race(pendingOn(kind), first, second);
  });

  it('an answer to one hand-over is not an answer to the next one to the same person', async () => {
    const w = world(pendingOn('no flow'));
    const asRead = { ...w.row };
    await w.service.decline('req-1', { reason: 'x' }, b);
    await w.service.assign('req-1', { assignee_user_id: B }, a);
    (
      w.service as unknown as { requests: { findWithType: jest.Mock } }
    ).requests.findWithType.mockResolvedValue(asRead);

    expect((await refused(w.service.receive('req-1', b))).code).toBe(
      'CONFLICT',
    );
    expect(w.row.handoverAt).not.toBeNull();
  });

  it.each([
    [
      'complete',
      (s: RequestsService) => s.complete('req-1', a, 'Bearer t'),
      'in_progress',
    ],
    [
      'hold',
      (s: RequestsService) =>
        s.hold('req-1', { reason: 'x', follow_up_date: LATER }, a),
      'in_progress',
    ],
    ['resume', (s: RequestsService) => s.resume('req-1', {}, a), 'on_hold'],
    [
      'return',
      (s: RequestsService) => s.returnToRequester('req-1', { note: 'x' }, a),
      'in_progress',
    ],
  ])('%s loses to a hand-over it did not see', async (_name, run, status) => {
    await race(working('no flow', { status }), assignToB, run);
  });

  it.each([
    ['complete', (s: RequestsService) => s.complete('req-1', a, 'Bearer t')],
    [
      'hold',
      (s: RequestsService) =>
        s.hold('req-1', { reason: 'x', follow_up_date: LATER }, a),
    ],
    [
      'return',
      (s: RequestsService) => s.returnToRequester('req-1', { note: 'x' }, a),
    ],
  ])('%s pressed twice counts once', async (_name, run) => {
    await race(working('no flow'), run, run);
  });

  it.each(['v1', 'v2'] as const)(
    '%s: advance does not leave a step handed on meanwhile',
    async (kind) => {
      const w = await race(working(kind), assignToB, (s) =>
        s.advance('req-1', { to_step: 'NEXT' }, a, 'Bearer t'),
      );
      expect(w.flows.move).not.toHaveBeenCalled();
      expect(w.flows.moveV2).not.toHaveBeenCalled();
    },
  );
});

describe('sub-requests that went along (R10)', () => {
  const sub = (id: string, overrides: Row = {}): Row => ({
    id,
    companyId: OSD,
    requestNo: id.toUpperCase(),
    typeCode: 'BS-01',
    status: 'in_progress',
    parentRequestId: 'req-1',
    ancestorIds: ['req-1'],
    currentStepCode: null,
    flowVersion: null,
    requesterId: A,
    requesterOrgUnitId: TEAM,
    receiverUserId: 'u-x',
    assigneeUserId: 'u-x',
    stepHolderUserId: null,
    handoverAt: null,
    handoverFromUserId: null,
    requestType: { name: 'งานย่อย' },
    disbursement: null,
    approvalCases: [],
    ...overrides,
  });

  it('go at once, and wait for nothing of their own', async () => {
    const w = world(working('no flow'), { subs: [sub('s-1')] });

    await w.service.assign(
      'req-1',
      { assignee_user_id: B, sub_request_ids: ['s-1'] },
      a,
    );

    expect(w.subs[0]).toMatchObject({
      requesterId: B,
      assigneeUserId: 'u-x',
      handoverAt: null,
    });
    // The mark that finds them again when B says no.
    expect(
      w.events.find((e) => e.type === 'request.requester_changed')?.data,
    ).toMatchObject({
      from: A,
      to: B,
      handover_at: (w.row.handoverAt as Date).toISOString(),
    });
  });

  it('come back with a decline, and only the ones that went along', async () => {
    const w = world(pendingOn('no flow'), {
      subs: [
        sub('s-1', { requesterId: B }),
        sub('s-own', { requesterId: B }),
        // Finished or handed elsewhere since: no longer the decliner's.
        sub('s-gone', { requesterId: C }),
      ],
      cameAlong: ['s-1', 's-gone'],
    });

    await w.service.decline('req-1', { reason: 'x' }, b);

    expect(w.subs.map((row) => row.requesterId)).toEqual([A, B, C]);
    expect(w.notifications.subRequestMoved).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's-1' }),
      A,
      expect.anything(),
    );
  });

  it('moved again before it was accepted: the chosen go on, the rest go back', async () => {
    const w = world(pendingOn('no flow'), {
      subs: [sub('s-1', { requesterId: B }), sub('s-2', { requesterId: B })],
      cameAlong: ['s-1', 's-2'],
    });

    await w.service.transfer(
      'req-1',
      { assignee_user_id: C, sub_request_ids: ['s-1'] },
      head,
    );

    expect(w.subs.map((row) => row.requesterId)).toEqual([C, A]);
  });

  it('a step the old requester had handed on, not accepted yet, comes back to the new one', async () => {
    const w = world(working('no flow'), {
      subs: [sub('s-1', { handoverFromUserId: A })],
    });

    await w.service.assign(
      'req-1',
      { assignee_user_id: B, sub_request_ids: ['s-1'] },
      a,
    );

    expect(w.subs[0].handoverFromUserId).toBe(B);
  });
});

describe('a hold names the day it is followed up (R11)', () => {
  const NOW = new Date('2026-12-28T18:30:00Z'); // 01:30 on 29 Dec in Bangkok

  it.each([
    ['missing', undefined, 'required'],
    ['blank', ' ', 'required'],
    ['not a date', '15/01/2570', 'invalid'],
    ['a day that does not exist', '2027-02-31', 'invalid'],
    ['past, by the Thai calendar', '2026-12-28', 'past'],
  ])('refuses one %s', (_what, value, reason) => {
    expect.assertions(1);
    try {
      followUpDate(value, NOW);
    } catch (error) {
      expect((error as AppError).details).toEqual([
        { field: 'follow_up_date', reason },
      ]);
    }
  });

  it.each(['2026-12-29', '2027-01-15'])('takes %s', (value) => {
    expect(followUpDate(value, NOW).toISOString()).toBe(
      `${value}T00:00:00.000Z`,
    );
  });

  it.each(KINDS)('%s: kept until the work resumes', async (kind) => {
    const w = world(working(kind));

    await w.service.hold(
      'req-1',
      { reason: 'รอใบเสนอราคา', follow_up_date: LATER },
      a,
    );
    expect(w.row).toMatchObject({
      status: 'on_hold',
      holdUntil: new Date(`${LATER}T00:00:00Z`),
    });
    expect(w.events[0]).toMatchObject({
      type: 'request.held',
      data: { reason: 'รอใบเสนอราคา', follow_up_date: LATER },
    });

    await w.service.resume('req-1', {}, a);
    expect(w.row).toMatchObject({ status: 'in_progress', holdUntil: null });
  });

  it('without one the work is not parked', async () => {
    const w = world(working('no flow'));
    await refused(w.service.hold('req-1', { reason: 'x' } as never, a));
    expect(w.writes()).toBe(0);
  });
});

describe('finished work needs somebody to check it (R14, G2)', () => {
  it('nobody to check: refused, and the request is as it was', async () => {
    const start = working('no flow', { formData: { amount: 5 } });
    const w = world(start, {
      assertRoutable: jest.fn(() =>
        Promise.reject(new AppError('ORG_SUPERVISOR_MISSING', 'ไม่มีหัวหน้า')),
      ),
    });

    const error = await refused(
      w.service.complete('req-1', a, 'Bearer t', {
        receiver_form_data: { note: 'เสร็จ' },
      }),
    );

    expect(error.code).toBe('ORG_SUPERVISOR_MISSING');
    expect(error.message).toContain('ไม่พบผู้ตรวจผลงาน');
    expect(w.row).toEqual(start);
    expect(w.events).toHaveLength(0);
    expect(w.sla.pause).not.toHaveBeenCalled();
  });

  it('asks the ladder that checks results, up the chart of whoever did it, with the answers', async () => {
    const w = world(working('no flow', { formData: { amount: 5 } }));
    await w.service.complete('req-1', a, 'Bearer t');
    expect(w.approvals.assertRoutable).toHaveBeenCalledWith({
      subjectType: 'request:IT',
      requesterId: REQUESTER,
      chartOwnerId: A,
      companyId: OSD,
      authorization: 'Bearer t',
      answers: { amount: 5 },
    });
  });
});

describe('a type created without saying how its SLA counts (R15)', () => {
  it.each([
    [{}, 'H8X5', 'SUBMIT'],
    [{ sla_coverage: 'H24X7', sla_starts_at: 'RECEIVE' }, 'H24X7', 'RECEIVE'],
  ])('%j → %s, %s', async (dto, slaCoverage, slaStartsAt) => {
    const w = world(working('no flow'));
    const create = jest.fn((_args: { data: Row }) =>
      Promise.resolve({ id: 'type-1' }),
    );
    const inside = w.service as unknown as {
      types: unknown;
      transactions: unknown;
    };
    inside.types = { findFirst: () => Promise.resolve(null) };
    inside.transactions = {
      execute: (work: (client: unknown) => unknown) =>
        work({
          requestType: {
            create,
            findUniqueOrThrow: () => Promise.resolve({ id: 'type-1' }),
          },
        }),
    };

    await w.service.createType(
      {
        code: 'NEW-01',
        name: 'ใหม่',
        form_schema: { type: 'object', properties: { a: { type: 'string' } } },
        ...dto,
      } as never,
      { ...a, companies: [{ id: OSD }] } as unknown as Principal,
    );

    expect(create.mock.calls[0][0].data).toMatchObject({
      slaCoverage,
      slaStartsAt,
    });
  });
});

describe('the old rule for work nobody has taken still stands', () => {
  it('returned before the new person accepted, it comes back to the last real holder', async () => {
    const w = world(pendingOn('no flow'), {
      teamBefore: { orgUnitId: 'ou-before' },
      subs: [
        {
          ...working('no flow'),
          id: 's-1',
          requesterId: B,
          receiverUserId: 'u-x',
          assigneeUserId: 'u-x',
          parentRequestId: 'req-1',
          ancestorIds: ['req-1'],
          flowVersion: null,
          currentStepCode: null,
          approvalCases: [],
          disbursement: null,
        },
      ],
      cameAlong: ['s-1'],
    });
    await w.service.returnToRequester('req-1', { note: 'x' }, head);

    expect(w.row).toMatchObject({
      status: 'returned',
      assigneeUserId: A,
      receiverOrgUnitId: 'ou-before',
      ...NONE,
    });
    expect(w.subs[0].requesterId).toBe(A);
    const again = await (
      w.service as unknown as {
        backToHolder(r: unknown, who: Principal): Promise<RequestWithType>;
      }
    ).backToHolder({ ...w.row }, requester);
    expect(again.receiverUserId).toBe(A);
  });

  it('returned once accepted, it stays with whoever accepted', async () => {
    const w = world(working('no flow', { assigneeUserId: B }));
    await w.service.returnToRequester('req-1', { note: 'x' }, head);

    expect(w.row).toMatchObject({ status: 'returned', assigneeUserId: B });
  });
});

describe('v2 and step moves write only what they read (R14)', () => {
  it('a head who moves a waiting v2 request wins over the receiver accepting it', async () => {
    const w = world(working('v2', { status: 'submitted' }));
    w.flows.load.mockImplementation(() => {
      Object.assign(w.row, { receiverUserId: B, assigneeUserId: B });
      return Promise.resolve(FLOW(2));
    });

    const error = await refused(w.service.receive('req-1', a));

    expect(error.code).toBe('CONFLICT');
    expect(w.flows.moveV2).not.toHaveBeenCalled();
    expect(w.events).toEqual([]);
  });

  it('a last v2 step the system closed meanwhile cannot be sent back to work', async () => {
    const w = world(working('v2', { status: 'approved' }));
    const flow = FLOW(2);
    flow.steps[0].scopeStatus = 'approved';
    flow.transitions[0].backward = true;
    w.flows.load.mockImplementation(() => {
      w.row.status = 'closed';
      return Promise.resolve(flow);
    });

    const error = await refused(
      w.service.advance('req-1', { to_step: 'NEXT' }, requester, 't'),
    );

    expect(error.code).toBe('CONFLICT');
    expect(w.flows.moveV2).not.toHaveBeenCalled();
    expect(w.row.status).toBe('closed');
  });

  it('work handed on while its step was asking for approval stays handed on, and the case is void', async () => {
    const w = world(working('v1'));
    const flow = FLOW(1);
    flow.steps[0].requiresApproval = true;
    w.flows.load.mockResolvedValue(flow);
    w.approvals.hasPublishedMatrix.mockResolvedValue(true);
    const closeOpenCases = jest.fn(() => Promise.resolve());
    Object.assign(w.approvals, {
      closeOpenCases,
      openCase: () => {
        Object.assign(w.row, pendingOn('v1'));
        return Promise.resolve({ id: 'case-1', status: 'pending', steps: [] });
      },
    });

    const error = await refused(
      w.service.advance('req-1', { to_step: 'NEXT' }, a, 't'),
    );

    expect(error.code).toBe('CONFLICT');
    expect(closeOpenCases).toHaveBeenCalledWith(
      expect.anything(),
      'req-1',
      'voided',
      a,
    );
    expect(w.row).toMatchObject({ status: 'in_progress', assigneeUserId: B });
  });
});
