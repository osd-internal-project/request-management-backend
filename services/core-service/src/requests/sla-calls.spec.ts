import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';
import { SLA_RULES } from './request-rules';
import type { Flow } from './request-flow';

/**
 * Which clock calls each move of a request makes, for a request submitted under the
 * rules of 28 ธ.ค. 2569 and for one from before — whose calls are the ones the code
 * made before them. What each call does to the clock is `sla/sla-rules.spec.ts`.
 */
const OSD = 'company-osd';
const REQUESTER = 'u-req';
const WORKER = 'u-worker';
const OTHER = 'u-other';
const HEAD = 'u-head';
const TEAM = 'ou-team';

const step = (code: string, scopeStatus: string, sortOrder: number) => ({
  code,
  name: code,
  sortOrder,
  scopeStatus,
  formSchema: null,
  subRequestTypes: [],
  requiredDocs: [],
  requiresApproval: false,
  assigneeRule: null,
  receiverRule: null,
  returnToStepCode: null,
  approvalLevels: null,
  slaHours: null,
});
const FLOW = {
  id: 'flow-v2',
  steps: [
    step('REQUEST', 'draft', 1),
    step('HEAD', 'pending_approval', 2),
    step('WORK', 'in_progress', 3),
    step('CONFIRM', 'approved', 4),
  ],
  transitions: [
    {
      fromStepCode: 'REQUEST',
      toStepCode: 'HEAD',
      sortOrder: 1,
      condition: null,
      backward: false,
    },
    {
      fromStepCode: 'HEAD',
      toStepCode: 'WORK',
      sortOrder: 1,
      condition: null,
      backward: false,
    },
    {
      fromStepCode: 'WORK',
      toStepCode: 'CONFIRM',
      sortOrder: 1,
      condition: null,
      backward: false,
    },
    {
      fromStepCode: 'WORK',
      toStepCode: 'REQUEST',
      sortOrder: 2,
      condition: null,
      backward: true,
    },
  ],
} as unknown as Flow;

const actor = (userId: string, led: string[] = []) =>
  ({
    userId,
    username: userId,
    displayName: userId,
    activeCompanyId: OSD,
    ledUnitIds: led,
    memberUnitIds: [],
    permissions: [
      'request.read',
      'request.create',
      'request.work',
      'request.transfer',
      'request.return',
    ],
  }) as unknown as Principal;

function request(overrides: Record<string, unknown>) {
  return {
    id: 'req-1',
    requestNo: 'OSD-IT-2701-0001',
    companyId: OSD,
    typeCode: 'IT',
    requestTypeId: 'type-it',
    status: 'submitted',
    slaRules: SLA_RULES,
    severity: null,
    requesterId: REQUESTER,
    receiverUserId: WORKER,
    assigneeUserId: null,
    stepHolderUserId: null,
    requesterOrgUnitId: 'ou-sales',
    receiverOrgUnitId: TEAM,
    completedAt: null,
    refId: null,
    formData: {},
    stepFormData: {},
    flowVersionId: null,
    flowVersion: null,
    currentStepCode: null,
    requestType: {
      code: 'IT',
      name: 'IT',
      formSchema: {},
      requiredDocs: [],
      refRequired: false,
      receiverUserId: null,
      receiveMode: 'POOL',
      approvalPolicy: {},
      subRequestTypes: [],
    },
    attachments: [],
    ...overrides,
  };
}

function serviceOn(row: Record<string, unknown>) {
  /** Every clock call, as `method:third argument when it is a status or outcome`. */
  const calls: string[] = [];
  const sla = new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (...args: unknown[]) => {
          if (method === 'isCaseType') return Promise.resolve(false);
          const detail = args.find(
            (arg, index) => index === 2 && typeof arg === 'string',
          );
          calls.push(detail ? `${method}:${String(detail)}` : method);
          return Promise.resolve();
        },
    },
  );
  const prisma = {
    request: {
      update: jest.fn(({ data }: { data: object }) =>
        Promise.resolve({ ...row, ...data }),
      ),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      findUniqueOrThrow: jest.fn(() => Promise.resolve(row)),
    },
    requestEvent: {
      findFirst: jest.fn(() => Promise.resolve(null)),
      create: jest.fn(() => Promise.resolve({})),
    },
    $queryRaw: jest.fn(() => Promise.resolve([])),
  };
  const service = new RequestsService(
    {
      findWithType: jest.fn(() => Promise.resolve(row)),
      findDetail: jest.fn(() => Promise.resolve(row)),
      findReceiver: jest.fn((id: string) => Promise.resolve({ id })),
      isTeamMember: jest.fn(() => Promise.resolve(true)),
      activeManagerOf: jest.fn(() => Promise.resolve(HEAD)),
      maySeeWorkThrough: jest.fn(() => Promise.resolve(true)),
      whoMayWork: jest.fn((ids: string[]) => Promise.resolve(ids)),
      teamMemberIds: jest.fn(() => Promise.resolve([WORKER, OTHER])),
      lastSentAwayFrom: jest.fn(() => Promise.resolve(null)),
      findChildTypes: jest.fn(() => Promise.resolve([])),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      unitOfMember: jest.fn(() => Promise.resolve(TEAM)),
      findAssignable: jest.fn((id: string) =>
        Promise.resolve({ id, name: id }),
      ),
    } as never,
    {
      issueUnused: jest.fn(() => Promise.resolve('OSD-IT-2701-0001')),
    } as never,
    {
      hasPublishedMatrix: jest.fn(() => Promise.resolve(false)),
      assertRoutable: jest.fn(() => Promise.resolve()),
      openStepCaseV2: jest.fn(() => Promise.resolve()),
    } as never,
    sla as never,
    { requestHandedOver: jest.fn(() => Promise.resolve()) } as never,
    { emit: jest.fn(() => Promise.resolve()) } as never,
    { record: jest.fn(() => Promise.resolve()) } as never,
    {
      execute: jest.fn((work: (client: unknown) => unknown) => work(prisma)),
    } as never,
    {
      load: jest.fn(() => Promise.resolve(FLOW)),
      latestFor: jest.fn(() => Promise.resolve(null)),
      moveV2: jest.fn(() => Promise.resolve(null)),
      announceV2: jest.fn(() => Promise.resolve()),
    } as never,
  );
  jest.spyOn(service, 'findOne').mockResolvedValue({} as never);
  return { service, calls };
}

const V2 = { flowVersionId: 'flow-v2', flowVersion: { schemaVersion: 2 } };

type Move = (service: RequestsService) => Promise<unknown>;
const assign: Move = (service) =>
  service.assign('req-1', { assignee_user_id: OTHER }, actor(WORKER));
const transfer: Move = (service) =>
  service.transfer('req-1', { assignee_user_id: OTHER }, actor(HEAD, [TEAM]));
const complete: Move = (service) =>
  service.complete('req-1', actor(WORKER), 'Bearer t');
const submit: Move = (service) =>
  service.submit('req-1', actor(REQUESTER), 'Bearer t');
const advance =
  (toStep: string, userId = WORKER): Move =>
  (service) =>
    service.advance('req-1', { to_step: toStep }, actor(userId), 'Bearer t');

const working = { status: 'in_progress', assigneeUserId: WORKER };

const MOVES: [string, Record<string, unknown>, Move, string[], string[]][] = [
  // name, request, move, calls from before, calls since
  [
    'โอนงาน before acceptance (ข้อ 13)',
    { assigneeUserId: WORKER },
    assign,
    ['markResponded'],
    ['handedOver'],
  ],
  [
    'โอนงาน mid-work',
    working,
    assign,
    ['resume', 'markResponded'],
    ['resume', 'markResponded', 'handedOver'],
  ],
  [
    'มอบหมายงาน before acceptance (ข้อ 13)',
    {},
    transfer,
    ['resume', 'markResponded'],
    ['handedOver'],
  ],
  [
    'มอบหมายงาน mid-work',
    working,
    transfer,
    ['resume', 'markResponded'],
    ['resume', 'markResponded', 'handedOver'],
  ],
  [
    'โอนงาน on a v2 step before acceptance (ข้อ 13)',
    { ...V2, currentStepCode: 'RECEIVE' },
    assign,
    ['markResponded'],
    ['handedOver'],
  ],
  [
    'โอนงาน on a v2 work step',
    { ...V2, ...working, currentStepCode: 'WORK' },
    assign,
    ['resume', 'markResponded'],
    ['resume', 'markResponded', 'handedOver'],
  ],
  [
    'ทำเสร็จแล้ว, a type nobody checks',
    working,
    complete,
    ['pause', 'stop:met'],
    ['landedOn:completed', 'stop:met'],
  ],
  [
    'ยื่นใหม่ after a return (G5)',
    { status: 'returned' },
    submit,
    [],
    ['resubmitted'],
  ],
  [
    'v2: ยื่นใหม่ into an approval',
    { ...V2, status: 'returned', currentStepCode: 'REQUEST' },
    advance('HEAD', REQUESTER),
    [],
    ['resubmitted', 'landedOn:pending_approval'],
  ],
  [
    'v2: the work goes to the requester to confirm (ข้อ 9)',
    { ...V2, ...working, currentStepCode: 'WORK' },
    advance('CONFIRM'),
    [],
    ['landedOn:approved'],
  ],
  [
    'v2: sent back to the requester (ข้อ 9)',
    { ...V2, ...working, currentStepCode: 'WORK' },
    advance('REQUEST'),
    [],
    ['landedOn:draft'],
  ],
];

describe('clock calls of a request sent since 28 ธ.ค. 2569', () => {
  it.each(MOVES)('%s', async (_name, row, move, _before, since) => {
    const { service, calls } = serviceOn(request(row));

    await move(service);

    expect(calls).toEqual(since);
  });
});

describe('clock calls of a request from before are the ones it always made', () => {
  it.each(MOVES)('%s', async (_name, row, move, before) => {
    const { service, calls } = serviceOn(request({ ...row, slaRules: null }));

    await move(service);

    expect(calls).toEqual(before);
  });
});

it('a draft from before, sent for the first time now, gets a new clock', async () => {
  const { service, calls } = serviceOn(
    request({ status: 'draft', requestNo: null, slaRules: null }),
  );

  await submit(service);

  expect(calls).toEqual(['start']);
});
