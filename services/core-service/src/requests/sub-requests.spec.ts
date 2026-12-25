import { Prisma } from '@prisma/client';
import { AppError, type Principal } from '@request-management/share';
import { RequestsService } from './requests.service';
import type { OpenSubRequest } from './sub-requests';

/**
 * A main request and its sub-requests (user decisions 24 ธ.ค. 2569): warned
 * about, asked about on cancel, handed on with the main. T-numbers are those of
 * `docs/plans/sub-request-independent.md`.
 */

const OSD = 'company-osd';
const REQUESTER = 'user-requester';
const HOLDER = 'user-holder';
const NEXT = 'user-next';
const TEAM = 'unit-team';

const principal = (userId: string, overrides: Partial<Principal> = {}) =>
  ({
    userId,
    activeCompanyId: OSD,
    username: userId,
    displayName: userId,
    orgUnitId: null,
    ledUnitIds: [],
    memberUnitIds: [],
    permissions: ['request.create', 'request.complete', 'request.read'],
    ...overrides,
  }) as unknown as Principal;

const main = (overrides: Record<string, unknown> = {}) => ({
  id: 'main',
  requestNo: 'MAIN-1',
  companyId: OSD,
  typeCode: 'ONB',
  status: 'in_progress',
  requesterId: REQUESTER,
  receiverUserId: 'user-receiver',
  assigneeUserId: HOLDER,
  stepHolderUserId: null,
  requesterOrgUnitId: null,
  receiverOrgUnitId: TEAM,
  parentRequestId: null,
  flowVersionId: null,
  flowVersion: null,
  currentStepCode: null,
  typeSnapshot: { subRequestTypes: [] },
  requestType: { name: 'รับพนักงาน', subRequestTypes: [] },
  attachments: [],
  events: [],
  ...overrides,
});

function sub(id: string, overrides: Partial<OpenSubRequest> = {}) {
  return {
    id,
    companyId: OSD,
    requestNo: `NO-${id}`,
    typeCode: 'IT',
    status: 'in_progress',
    parentRequestId: 'main',
    parentStepCode: null,
    ancestorIds: ['main'],
    currentStepCode: null,
    flowVersionId: null,
    requesterId: HOLDER,
    requesterOrgUnitId: 'unit-old',
    receiverUserId: 'user-worker',
    assigneeUserId: null,
    stepHolderUserId: null,
    requestType: { name: 'บัญชี IT' },
    flowVersion: null,
    requester: { id: HOLDER, displayName: 'ผู้ถือ' },
    receiver: { id: 'user-worker', displayName: 'คนทำ' },
    assignee: null,
    disbursement: null,
    approvalCases: [],
    ...overrides,
  };
}

interface Options {
  request?: Record<string, unknown>;
  open?: OpenSubRequest[];
  children?: { typeCode: string; status: string; parentStepCode?: string }[];
  /** Rows that are no longer where they were read when the write arrives. */
  movedOn?: string[];
  visible?: boolean;
  /** Fails the audit write of this request, after its row was updated. */
  failOn?: string;
}

function serviceWith(options: Options = {}) {
  const writes: { id: string; where: object; data: object }[] = [];
  const events: Record<string, unknown>[] = [];
  let committed = false;

  const write = (args: { where: { id: string }; data: object }) => {
    if (options.movedOn?.includes(args.where.id)) {
      return Promise.reject(
        new Prisma.PrismaClientKnownRequestError('gone', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
    }
    writes.push({ id: args.where.id, ...args });
    return Promise.resolve({ id: args.where.id, ...args.data });
  };
  const prisma = {
    request: {
      update: jest.fn(write),
      updateMany: jest.fn((args: Parameters<typeof write>[0]) =>
        write(args).then(() => ({ count: 1 })),
      ),
      findUniqueOrThrow: jest.fn(() => Promise.resolve({ id: 'main' })),
    },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    requestEvent: {
      findFirst: jest.fn(() => Promise.resolve(null)),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        events.push(data);
        return Promise.resolve({});
      }),
    },
  };
  const request = main(options.request);
  const notifications = {
    requestCancelled: jest.fn((..._args: unknown[]) => Promise.resolve()),
    approvalWithdrawn: jest.fn(() => Promise.resolve()),
    requestHandedOver: jest.fn(() => Promise.resolve()),
    subRequestMoved: jest.fn((..._args: unknown[]) => Promise.resolve()),
  };
  const emit = jest.fn((_event: { payload: { request_id: string } }) =>
    Promise.resolve(),
  );
  const approvals = {
    closeOpenCases: jest.fn(() => Promise.resolve()),
    coveringFor: jest.fn(() => Promise.resolve([])),
  };

  const service = Object.assign(Object.create(RequestsService.prototype), {
    guards: new Map(),
    requests: {
      findWithType: jest.fn(() => Promise.resolve(request)),
      findDetail: jest.fn(() => Promise.resolve(request)),
      countWhere: jest.fn(() =>
        Promise.resolve(options.visible === false ? 0 : 1),
      ),
      findOpenDescendants: jest.fn(() => Promise.resolve(options.open ?? [])),
      findChildTypes: jest.fn(() => Promise.resolve(options.children ?? [])),
      findReceiver: jest.fn((id: string) => Promise.resolve({ id })),
      maySeeWorkThrough: jest.fn(() => Promise.resolve(true)),
      isTeamMember: jest.fn(() => Promise.resolve(true)),
    },
    types: {
      findMany: jest.fn(() =>
        Promise.resolve([{ code: 'IT', name: 'บัญชี IT' }]),
      ),
    },
    orgUnits: {
      unitOfMember: jest.fn(() => Promise.resolve('unit-next')),
      ancestorIdsOf: jest.fn(() => Promise.resolve([])),
    },
    approvals,
    notifications,
    domainEvents: { emit },
    sla: {
      stop: jest.fn(() => Promise.resolve()),
      resume: jest.fn(() => Promise.resolve()),
      markResponded: jest.fn(() => Promise.resolve()),
      caseTargetsOf: jest.fn(() => Promise.resolve(new Map())),
    },
    audit: {
      record: jest.fn((entry: { resourceId: string }) =>
        entry.resourceId === options.failOn
          ? Promise.reject(new Error('database went away'))
          : Promise.resolve(),
      ),
    },
    transactions: {
      execute: async (work: (client: unknown) => Promise<unknown>) => {
        const result = await work(prisma);
        committed = true;
        return result;
      },
    },
    flows: { leave: jest.fn(() => Promise.resolve()) },
    logger: { warn: jest.fn() },
  }) as RequestsService;

  return {
    service,
    writes,
    events,
    notifications,
    emit,
    approvals,
    committed: () => committed,
    writeOf: (id: string) => writes.find((entry) => entry.id === id),
  };
}

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('what is open and what is missing', () => {
  it('T5 names every level, who may be cancelled and who may move', async () => {
    const { service } = serviceWith({
      open: [
        sub('a'),
        sub('b', { parentRequestId: 'a', ancestorIds: ['main', 'a'] }),
        sub('c', { status: 'completed', requesterId: REQUESTER }),
      ],
    });

    const { open } = await service.subRequestSummary('main', principal(HOLDER));

    expect(
      open.map(({ id, depth, movable, cancelBlocked }) => ({
        id,
        depth,
        movable,
        cancelBlocked,
      })),
    ).toEqual([
      { id: 'a', depth: 1, movable: true, cancelBlocked: null },
      { id: 'b', depth: 2, movable: false, cancelBlocked: null },
      { id: 'c', depth: 1, movable: false, cancelBlocked: 'งานเสร็จแล้ว' },
    ]);
  });

  it.each(['cancelled', 'rejected'])(
    'T5 a %s child leaves its checklist item missing',
    async (status) => {
      const { service } = serviceWith({
        request: {
          typeSnapshot: {
            subRequestTypes: [
              { code: 'IT', name: 'บัญชี IT', required: true },
              { code: 'EQ', name: 'อุปกรณ์', required: false },
            ],
          },
        },
        children: [{ typeCode: 'IT', status }],
      });

      const { missing } = await service.subRequestSummary(
        'main',
        principal(HOLDER),
      );

      expect(missing).toEqual([
        { code: 'IT', name: 'บัญชี IT', stepCode: null },
      ]);
    },
  );

  it('T6 is empty when nothing is open and nothing was asked for', async () => {
    const { service } = serviceWith();

    await expect(
      service.subRequestSummary('main', principal(HOLDER)),
    ).resolves.toEqual({ open: [], missing: [] });
  });

  it('T5 answers NOT_FOUND to somebody who cannot open the main request', async () => {
    const { service } = serviceWith({ visible: false });

    const error = await refusal(
      service.subRequestSummary('main', principal('user-stranger')),
    );
    expect(error.code).toBe('NOT_FOUND');
  });
});

describe('cancelling a main request', () => {
  const reason = 'ลูกค้ายกเลิก';

  it('T9 refuses to go on without a choice, and writes nothing', async () => {
    const { service, writes } = serviceWith({
      open: [sub('a'), sub('d', { requestNo: null, status: 'draft' })],
    });

    const error = await refusal(
      service.cancel('main', { reason }, principal(REQUESTER)),
    );

    expect(error.code).toBe('REQ_SUB_CHOICE_REQUIRED');
    expect(error.details).toEqual([
      { field: 'sub_requests', reason: 'NO-a' },
      { field: 'sub_requests', reason: 'ร่าง · บัญชี IT' },
    ]);
    expect(writes).toHaveLength(0);
  });

  it('T7 T8 cancels every level along with it, saying which main', async () => {
    const { service, writes, events, emit, approvals } = serviceWith({
      open: [
        sub('a'),
        sub('b', {
          parentRequestId: 'a',
          ancestorIds: ['main', 'a'],
          status: 'pending_approval',
        }),
        sub('c', { ancestorIds: ['main', 'a', 'b'], status: 'on_hold' }),
      ],
    });

    const result = await service.cancel(
      'main',
      { reason, sub_requests: 'cancel' },
      principal(REQUESTER),
    );

    expect(writes.map((entry) => entry.id)).toEqual(['main', 'a', 'b', 'c']);
    expect(writes[1].data).toMatchObject({
      status: 'cancelled',
      cancelReason: 'ยกเลิกตาม MAIN-1: ลูกค้ายกเลิก',
    });
    expect(events[1].data).toMatchObject({ cancelled_with: 'main' });
    expect(approvals.closeOpenCases).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls.map(([event]) => event.payload.request_id)).toEqual([
      'main',
      'a',
      'b',
      'c',
    ]);
    expect(result.sub_requests).toEqual({
      cancelled: ['NO-a', 'NO-b', 'NO-c'],
      skipped: [],
    });
  });

  it('tells the one who raised a sub-request, and those doing it', async () => {
    const { service, notifications } = serviceWith({
      open: [sub('a'), sub('d', { status: 'draft' })],
    });

    await service.cancel(
      'main',
      { reason, sub_requests: 'cancel' },
      principal(REQUESTER),
    );

    expect(
      notifications.requestCancelled.mock.calls.map((call) => call[1]),
    ).toEqual([
      ['user-receiver', HOLDER],
      [HOLDER, 'user-worker', null],
      // A draft was never in its receiver's hands.
      [HOLDER],
    ]);
  });

  it('T10 leaves finished work and what another module holds, and reports them', async () => {
    const { service, writes } = serviceWith({
      open: [sub('a'), sub('done', { status: 'completed' }), sub('paid')],
    });
    service.addGuard('cancel', ({ id }) =>
      id === 'paid'
        ? Promise.reject(new AppError('CONFLICT', 'จ่ายเงินแล้ว'))
        : Promise.resolve(),
    );

    const result = await service.cancel(
      'main',
      { reason, sub_requests: 'cancel' },
      principal(REQUESTER),
    );

    expect(writes.map((entry) => entry.id)).toEqual(['main', 'a']);
    expect(result.sub_requests.skipped).toEqual([
      { request: 'NO-done', reason: 'งานเสร็จแล้ว' },
      { request: 'NO-paid', reason: 'จ่ายเงินแล้ว' },
    ]);
  });

  it('does not ask when nothing open could be cancelled anyway', async () => {
    const { service, writes } = serviceWith({
      open: [sub('done', { status: 'completed' })],
    });

    await service.cancel('main', { reason }, principal(REQUESTER));

    expect(writes.map((entry) => entry.id)).toEqual(['main']);
  });

  it('T11 keep leaves every one of them alone', async () => {
    const { service, writes } = serviceWith({ open: [sub('a')] });

    await service.cancel(
      'main',
      { reason, sub_requests: 'keep' },
      principal(REQUESTER),
    );

    expect(writes.map((entry) => entry.id)).toEqual(['main']);
  });

  it('T11 one failure fails the whole transaction, and nobody is told', async () => {
    const { service, committed, emit, notifications } = serviceWith({
      open: [sub('a'), sub('b')],
      failOn: 'b',
    });

    await expect(
      service.cancel(
        'main',
        { reason, sub_requests: 'cancel' },
        principal(REQUESTER),
      ),
    ).rejects.toThrow('database went away');

    expect(committed()).toBe(false);
    expect(emit).not.toHaveBeenCalled();
    expect(notifications.requestCancelled).not.toHaveBeenCalled();
  });

  it('skips one that somebody finished while the dialog was open', async () => {
    const { service } = serviceWith({
      open: [sub('a'), sub('b')],
      movedOn: ['a'],
    });

    const result = await service.cancel(
      'main',
      { reason, sub_requests: 'cancel' },
      principal(REQUESTER),
    );

    expect(result.sub_requests).toEqual({
      cancelled: ['NO-b'],
      skipped: [{ request: 'NO-a', reason: 'สถานะเปลี่ยนไปแล้ว' }],
    });
  });

  it('refuses somebody with no say over the main request', async () => {
    const { service, writes } = serviceWith({ open: [sub('a')] });

    const error = await refusal(
      service.cancel(
        'main',
        { reason, sub_requests: 'cancel' },
        principal('user-stranger'),
      ),
    );

    expect(error.code).toBe('FORBIDDEN');
    expect(writes).toHaveLength(0);
  });
});

describe('handing a main request on with its sub-requests', () => {
  const lead = principal('user-lead', {
    ledUnitIds: [TEAM],
    permissions: ['request.transfer'],
  });
  const ways = [
    [
      'โอนงาน',
      (service: RequestsService, ids?: string[]) =>
        service.assign(
          'main',
          { assignee_user_id: NEXT, sub_request_ids: ids },
          principal(HOLDER),
        ),
    ],
    [
      'มอบหมายงาน',
      (service: RequestsService, ids?: string[]) =>
        service.transfer(
          'main',
          { assignee_user_id: NEXT, sub_request_ids: ids },
          lead,
        ),
    ],
  ] as const;

  it.each(ways)(
    'T12 T13 %s makes the new person their requester',
    async (_name, hand) => {
      const { service, writeOf, events, notifications } = serviceWith({
        open: [sub('a'), sub('b')],
      });

      await hand(service, ['a']);

      expect(writeOf('a')).toMatchObject({
        where: { id: 'a', requesterId: HOLDER, status: 'in_progress' },
        data: { requesterId: NEXT, requesterOrgUnitId: 'unit-next' },
      });
      expect(writeOf('b')).toBeUndefined();
      expect(events.at(-1)).toMatchObject({
        requestId: 'a',
        type: 'request.requester_changed',
        data: { from: HOLDER, to: NEXT, main_id: 'main' },
      });
      expect(notifications.subRequestMoved).toHaveBeenCalledTimes(1);
      expect(notifications.subRequestMoved.mock.calls[0][1]).toBe(NEXT);
    },
  );

  it('T13 a v2 flow moves them too', async () => {
    const { service, writeOf } = serviceWith({
      request: { flowVersionId: 'fv', flowVersion: { schemaVersion: 2 } },
      open: [sub('a')],
    });

    await ways[0][1](service, ['a']);

    expect(writeOf('a')?.data).toMatchObject({ requesterId: NEXT });
  });

  it('takes along a step the old requester was holding', async () => {
    const { service, writeOf } = serviceWith({
      open: [
        sub('v2', {
          stepHolderUserId: HOLDER,
          flowVersion: { schemaVersion: 2 },
        }),
        sub('v1', {
          currentStepCode: 'CHECK',
          assigneeUserId: HOLDER,
          flowVersion: { schemaVersion: 1 },
        }),
      ],
    });

    await ways[0][1](service, ['v2', 'v1']);

    expect(writeOf('v2')?.data).toMatchObject({ stepHolderUserId: null });
    expect(writeOf('v1')?.data).toMatchObject({ assigneeUserId: NEXT });
  });

  it('T14 leaves them where they are when none is chosen', async () => {
    const { service, writes } = serviceWith({ open: [sub('a')] });

    await ways[0][1](service);

    expect(writes.map((entry) => entry.id)).toEqual(['main']);
  });

  it.each([
    ['somebody else raised it', sub('a', { requesterId: REQUESTER })],
    ['it is a level further down', sub('a', { parentRequestId: 'x' })],
    ['the new person is doing it', sub('a', { assigneeUserId: NEXT })],
    ['it has a disbursement', sub('a', { disbursement: { id: 'd' } })],
    [
      'the new person is to approve it',
      sub('a', {
        approvalCases: [
          { steps: [{ approverUserId: null, candidateUserIds: [NEXT] }] },
        ],
      }),
    ],
  ])('T15 refuses, main request included, when %s', async (_why, row) => {
    for (const [, hand] of ways) {
      const { service, writes } = serviceWith({ open: [row, sub('ok')] });

      const error = await refusal(hand(service, ['ok', 'a']));

      expect(error.code).toBe('VALIDATION_FAILED');
      expect(error.details).toHaveLength(1);
      expect(error.details?.[0].field).toBe('sub_request_ids');
      expect(writes).toHaveLength(0);
    }
  });

  it('T16 answers CONFLICT when one changed hands meanwhile', async () => {
    const { service, committed } = serviceWith({
      open: [sub('a')],
      movedOn: ['a'],
    });

    const error = await refusal(ways[0][1](service, ['a']));

    expect(error.code).toBe('CONFLICT');
    expect(committed()).toBe(false);
  });
});

describe('raising a sub-request', () => {
  const raise = (who: Principal, options: Options = {}) =>
    refusal(serviceWith(options).service.listTypes(who, 'main'));

  it('T17 is refused to somebody who handed the work on, and hidden from an outsider', async () => {
    expect((await raise(principal('user-receiver'))).code).toBe('FORBIDDEN');
    expect(
      (await raise(principal('user-stranger'), { visible: false })).code,
    ).toBe('NOT_FOUND');
  });

  it.each(['cancelled', 'rejected'])(
    'T18 is refused under a %s main',
    async (status) => {
      const error = await raise(principal(REQUESTER), { request: { status } });

      expect(error.code).toBe('REQ_STATE_INVALID');
      expect(error.details).toEqual([
        { field: 'parent_request_id', reason: status },
      ]);
    },
  );

  it.each([
    ['the requester', principal(REQUESTER)],
    ['whoever is responsible', principal(HOLDER)],
    ['the receiving head', principal('user-lead', { ledUnitIds: [TEAM] })],
  ])('T17 T18 is open to %s, under a closed main too', async (_who, actor) => {
    const { service } = serviceWith({ request: { status: 'closed' } });

    await expect(service.listTypes(actor, 'main')).resolves.toHaveLength(1);
  });
});
