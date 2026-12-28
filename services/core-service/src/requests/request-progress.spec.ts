import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';

const REQUESTER = 'user-requester';
const WORKER = 'user-worker';

const as = (userId: string) =>
  ({
    userId,
    displayName: `ชื่อ ${userId}`,
    activeCompanyId: 'company-osd',
    username: userId,
    permissions: [],
  }) as unknown as Principal;

function serviceWith(
  request: Record<string, unknown>,
  tell: () => void = () => undefined,
) {
  const order: string[] = [];
  const write = (args: { data: object }) => {
    order.push('write');
    return Promise.resolve({ id: 'req-1', ...args.data });
  };
  const prisma = {
    request: {
      update: jest.fn(write),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    requestEvent: {
      findFirst: jest.fn(() => Promise.resolve({ type: 'request.accepted' })),
      create: jest.fn(() => Promise.resolve({})),
    },
  };
  const requestProgress = jest.fn((..._args: unknown[]) => {
    order.push('tell');
    tell();
    return Promise.resolve();
  });
  const nothing = () => Promise.resolve();
  const service = Object.assign(Object.create(RequestsService.prototype), {
    guards: new Map(),
    requests: {
      findWithType: jest.fn(() =>
        Promise.resolve({
          id: 'req-1',
          companyId: 'company-osd',
          typeCode: 'IT',
          requesterId: REQUESTER,
          receiverUserId: WORKER,
          assigneeUserId: WORKER,
          receiverOrgUnitId: null,
          requesterOrgUnitId: null,
          stepHolderUserId: null,
          flowVersionId: null,
          currentStepCode: null,
          formData: {},
          stepFormData: {},
          attachments: [],
          requestType: {},
          ...request,
        }),
      ),
    },
    comments: { create: jest.fn(() => Promise.resolve({ id: 'comment-1' })) },
    approvals: { hasPublishedMatrix: () => Promise.resolve(false) },
    sla: {
      pause: nothing,
      resume: nothing,
      stop: nothing,
      markResponded: nothing,
    },
    audit: { record: nothing },
    transactions: {
      execute: (work: (client: unknown) => unknown) => work(prisma),
    },
    flows: {
      load: () =>
        Promise.resolve({
          schemaVersion: 2,
          steps: [
            {
              code: 'DONE',
              name: 'ปิดรายการ',
              sortOrder: 1,
              scopeStatus: 'approved',
              formSchema: null,
            },
          ],
          transitions: [],
        }),
      finishV2: nothing,
      announceV2: nothing,
    },
    notifications: { requestProgress, requestHandedOver: nothing },
    logger: { warn: jest.fn() },
  }) as RequestsService;
  jest
    .spyOn(service, 'findOne')
    .mockResolvedValue({ id: 'req-1', requesterId: REQUESTER } as never);
  return { service, requestProgress, order };
}

const CASES: [
  string,
  Record<string, unknown>,
  string,
  (service: RequestsService, actor: Principal) => Promise<unknown>,
  string | undefined,
][] = [
  [
    'received',
    { status: 'submitted' },
    WORKER,
    (service, actor) => service.receive('req-1', actor),
    undefined,
  ],
  [
    'held',
    { status: 'in_progress' },
    WORKER,
    (service, actor) =>
      service.hold(
        'req-1',
        { reason: 'รอ vendor', follow_up_date: '2099-01-05' } as never,
        actor,
      ),
    'รอ vendor',
  ],
  [
    'resumed',
    { status: 'on_hold' },
    WORKER,
    (service, actor) => service.resume('req-1', { note: 'ได้ของแล้ว' }, actor),
    'ได้ของแล้ว',
  ],
  [
    'commented',
    { status: 'in_progress' },
    REQUESTER,
    (service, actor) =>
      service.addComment('req-1', { body: 'ถึงไหนแล้ว' }, actor),
    'ถึงไหนแล้ว',
  ],
  [
    'closed',
    { status: 'completed' },
    REQUESTER,
    (service, actor) => service.close('req-1', actor, { note: 'ขอบคุณ' }),
    'ขอบคุณ',
  ],
  [
    'closed',
    {
      status: 'approved',
      flowVersionId: 'fv-1',
      flowVersion: { schemaVersion: 2 },
      currentStepCode: 'DONE',
    },
    REQUESTER,
    (service, actor) => service.advance('req-1', { to_step: 'END' }, actor, ''),
    undefined,
  ],
];

describe('ข้อ 14: each action tells the other side once it has committed', () => {
  it.each(CASES)('%s (%j)', async (progress, request, actor, act, text) => {
    const { service, requestProgress, order } = serviceWith(request);

    await act(service, as(actor));

    expect(requestProgress.mock.calls).toEqual([
      [
        'req-1',
        progress,
        { userId: actor, displayName: `ชื่อ ${actor}` },
        text,
      ],
    ]);
    expect(order.at(-1)).toBe('tell');
  });

  it.each(CASES)(
    '%s (%j) stands when the notice fails',
    async (_progress, request, actor, act) => {
      const { service } = serviceWith(request, () => {
        throw new Error('down');
      });

      await expect(act(service, as(actor))).resolves.toBeDefined();
    },
  );

  it('a refused action tells nobody', async () => {
    const { service, requestProgress } = serviceWith({ status: 'on_hold' });

    await expect(
      service.hold(
        'req-1',
        { reason: 'x', follow_up_date: '2099-01-05' } as never,
        as(WORKER),
      ),
    ).rejects.toMatchObject({ code: 'REQ_STATE_INVALID' });
    expect(requestProgress).not.toHaveBeenCalled();
  });
});
