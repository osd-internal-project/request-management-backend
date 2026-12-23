import { Prisma } from '@prisma/client';
import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';

const OSD = 'company-osd';
const WORKER = 'user-worker';
const REQUESTER = 'user-requester';
const DONE_AT = new Date('2026-12-21T05:00:00Z');

const principal = (userId: string = REQUESTER) =>
  ({
    userId,
    activeCompanyId: OSD,
    username: userId,
    permissions: ['request.create'],
  }) as unknown as Principal;

const completed = (overrides: Record<string, unknown> = {}) => ({
  id: 'req-1',
  requestNo: 'OSD-EN-02-26120001',
  companyId: OSD,
  typeCode: 'EN-02',
  status: 'completed',
  completedAt: DONE_AT,
  requesterId: REQUESTER,
  receiverUserId: 'user-receiver',
  assigneeUserId: WORKER,
  flowVersionId: null,
  currentStepCode: null,
  requestType: {},
  ...overrides,
});

function serviceWith(
  options: {
    request?: Record<string, unknown>;
    hasMatrix?: boolean;
    /** The later of `request.accepted` / `request.reopened` on record. */
    lastEvent?: string | null;
    movedMeanwhile?: boolean;
  } = {},
) {
  const update = jest.fn((args: { where: unknown; data: object }) =>
    options.movedMeanwhile
      ? Promise.reject(
          new Prisma.PrismaClientKnownRequestError('gone', {
            code: 'P2025',
            clientVersion: 'test',
          }),
        )
      : Promise.resolve({ id: 'req-1', ...args.data }),
  );
  const create = jest.fn((_args: { data: Record<string, unknown> }) =>
    Promise.resolve({}),
  );
  const prisma = {
    request: { update },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    requestEvent: {
      findFirst: jest.fn(() =>
        Promise.resolve(options.lastEvent ? { type: options.lastEvent } : null),
      ),
      create,
    },
  };
  const slaReopen = jest.fn(() => Promise.resolve());
  const reenter = jest.fn(() => Promise.resolve());
  const enter = jest.fn(() => Promise.resolve());
  const requestHandedOver = jest.fn((..._args: unknown[]) => Promise.resolve());

  const service = Object.assign(Object.create(RequestsService.prototype), {
    requests: {
      findWithType: jest.fn(() => Promise.resolve(completed(options.request))),
      findOpenChildren: jest.fn(() => Promise.resolve([])),
    },
    approvals: {
      hasPublishedMatrix: jest.fn(() =>
        Promise.resolve(options.hasMatrix ?? false),
      ),
    },
    sla: { reopen: slaReopen, stop: jest.fn(() => Promise.resolve()) },
    audit: { record: jest.fn(() => Promise.resolve()) },
    transactions: {
      execute: (work: (client: unknown) => unknown) => work(prisma),
    },
    flows: {
      load: jest.fn(() =>
        Promise.resolve({
          steps: [{ code: 'CHECK', name: 'ตรวจ' }],
          transitions: [],
        }),
      ),
      enter,
      reenter,
    },
    notifications: { requestHandedOver },
    logger: { warn: jest.fn() },
  }) as RequestsService;

  const events = () => create.mock.calls.map(([args]) => args.data);
  return {
    service,
    update,
    events,
    slaReopen,
    reenter,
    enter,
    requestHandedOver,
  };
}

const because = { reason: ' ยังไม่ได้ส่งไฟล์ ' };

describe('the requester sends finished work back (23 ธ.ค. 2569)', () => {
  it('returns it to in_progress, clears completedAt and keeps the assignee', async () => {
    const { service, update, slaReopen } = serviceWith();

    await service.reopen('req-1', because, principal());

    expect(update).toHaveBeenCalledWith({
      where: { id: 'req-1', status: 'completed' },
      data: { status: 'in_progress', completedAt: null, updatedBy: REQUESTER },
    });
    expect(slaReopen).toHaveBeenCalledTimes(1);
  });

  it('keeps the reason and the earlier completion on the timeline', async () => {
    const { service, events } = serviceWith();

    await service.reopen('req-1', because, principal());

    expect(events()).toEqual([
      expect.objectContaining({
        type: 'request.reopened',
        fromStatus: 'completed',
        toStatus: 'in_progress',
        data: {
          reason: 'ยังไม่ได้ส่งไฟล์',
          completedAt: DONE_AT.toISOString(),
        },
      }),
    ]);
  });

  it('announces it with the reason', async () => {
    const { service, requestHandedOver } = serviceWith();

    await service.reopen('req-1', because, principal());

    expect(requestHandedOver.mock.calls[0].slice(3)).toEqual([
      'reopen',
      because.reason,
    ]);
  });

  it('opens the last v1 step again without re-running its assignee rule', async () => {
    const { service, reenter, enter } = serviceWith({
      request: {
        flowVersionId: 'fv-1',
        flowVersion: { schemaVersion: 1 },
        currentStepCode: 'CHECK',
      },
    });

    await service.reopen('req-1', because, principal());

    expect(reenter).toHaveBeenCalledWith(
      expect.anything(),
      'req-1',
      expect.objectContaining({ code: 'CHECK' }),
      expect.anything(),
    );
    expect(enter).not.toHaveBeenCalled();
  });

  it('is allowed once the result was accepted, even if a matrix was published since', async () => {
    const { service, update } = serviceWith({
      hasMatrix: true,
      lastEvent: 'request.accepted',
    });

    await service.reopen('req-1', because, principal());

    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['somebody else', {}, WORKER, because, 'FORBIDDEN'],
    [
      'approved work',
      { request: { status: 'approved' } },
      REQUESTER,
      because,
      'REQ_STATE_INVALID',
    ],
    [
      'work waiting for its approver',
      { request: { status: 'pending_approval' } },
      REQUESTER,
      because,
      'REQ_STATE_INVALID',
    ],
    ['a blank reason', {}, REQUESTER, { reason: '  ' }, 'VALIDATION_FAILED'],
    [
      'a result an approver still has to judge',
      { hasMatrix: true },
      REQUESTER,
      because,
      'REQ_STATE_INVALID',
    ],
    [
      'work nobody was responsible for',
      { request: { assigneeUserId: null, receiverUserId: null } },
      REQUESTER,
      because,
      'REQ_STATE_INVALID',
    ],
    [
      'a v2 flow',
      { request: { flowVersionId: 'fv-2', flowVersion: { schemaVersion: 2 } } },
      REQUESTER,
      because,
      'REQ_STEP_INVALID',
    ],
  ])('refuses %s', async (_name, options, userId, dto, code) => {
    const { service, update, requestHandedOver } = serviceWith(options);

    await expect(
      service.reopen('req-1', dto, principal(userId)),
    ).rejects.toMatchObject({ code });
    expect(update).not.toHaveBeenCalled();
    expect(requestHandedOver).not.toHaveBeenCalled();
  });

  it('answers 409 when the request moved meanwhile', async () => {
    const { service } = serviceWith({ movedMeanwhile: true });

    await expect(
      service.reopen('req-1', because, principal()),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('closing after a send-back', () => {
  it('does not count the acceptance the send-back cancelled', async () => {
    const { service, update } = serviceWith({
      hasMatrix: true,
      lastEvent: 'request.reopened',
    });

    await expect(service.close('req-1', principal())).rejects.toMatchObject({
      code: 'REQ_STATE_INVALID',
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('answers 409 when another tab sent it back first', async () => {
    const { service } = serviceWith({
      lastEvent: 'request.accepted',
      movedMeanwhile: true,
    });

    await expect(service.close('req-1', principal())).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});
