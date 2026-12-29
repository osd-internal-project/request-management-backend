import type { Principal } from '@request-management/share';
import type { Flow } from '../requests/request-flow';
import { ApprovalsService, type RoundRequest } from './approvals.service';
import type { OpenRound } from './approval-case.repository';

const OSD = 'company-osd';
const REQUESTER = 'user-requester';
const actor = {
  userId: REQUESTER,
  username: REQUESTER,
  displayName: 'สมชาย',
  activeCompanyId: OSD,
  // Only the fields these paths read.
} as unknown as Principal;

/** Each level names its person, so the chain says who is asked. */
const level = (userId: string, more = {}) => ({
  type: 'user',
  value: userId,
  label: userId,
  ...more,
});
const OVER_LIMIT = { field: 'amount', op: 'gt', value: 5000 };

const flow = {
  schemaVersion: 2,
  steps: [
    { code: 'REQUEST', scopeStatus: 'draft' },
    {
      code: 'HEAD',
      scopeStatus: 'pending_approval',
      returnToStepCode: 'REQUEST',
      approvalLevels: [level('head')],
    },
    {
      code: 'EXEC',
      scopeStatus: 'pending_approval',
      returnToStepCode: 'REQUEST',
      approvalLevels: [level('exec')],
    },
    { code: 'WORK', scopeStatus: 'in_progress' },
  ],
  transitions: [
    { fromStepCode: 'REQUEST', toStepCode: 'HEAD', backward: false },
    { fromStepCode: 'HEAD', toStepCode: 'EXEC', backward: false },
    { fromStepCode: 'EXEC', toStepCode: 'WORK', backward: false },
  ],
  // Only what the route from a step reads.
} as unknown as Flow;

function round(more: Partial<Record<keyof OpenRound, unknown>> = {}) {
  return {
    id: 'case-1',
    companyId: OSD,
    requestId: 'req-1',
    subjectType: 'request:DSC:pre',
    subjectId: 'REQ-1',
    status: 'pending',
    currentStep: 1,
    matrixId: 'matrix-v3',
    matrixVersion: 3,
    snapshotVersion: 1,
    currency: null,
    steps: [
      { stepNo: 1, status: 'pending', votes: [], candidateUserIds: ['head'] },
      { stepNo: 2, status: 'waiting', votes: [], candidateUserIds: ['exec'] },
    ],
    ...more,
  } as unknown as OpenRound;
}

const headApproved = {
  currentStep: 2,
  steps: [
    {
      stepNo: 1,
      status: 'approved',
      votes: [{ id: 'v' }],
      candidateUserIds: ['head'],
    },
    { stepNo: 2, status: 'pending', votes: [], candidateUserIds: ['exec'] },
  ],
};

function request(currentStepCode: string | null = null): RoundRequest {
  return {
    id: 'req-1',
    typeCode: 'DSC',
    requesterId: REQUESTER,
    receiverUserId: 'user-receiver',
    assigneeUserId: null,
    completedAt: null,
    currentStepCode,
    flowVersionId: currentStepCode ? 'flow-1' : null,
    flowVersion: currentStepCode ? { schemaVersion: 2 } : null,
  } as unknown as RoundRequest;
}

function serviceWith(
  options: { levels?: unknown[]; claimed?: number; holds?: boolean } = {},
) {
  const updateMany = jest.fn(() =>
    Promise.resolve({ count: options.claimed ?? 1 }),
  );
  const create = jest.fn(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({
      ...data,
      id: 'case-2',
      status: 'pending',
      steps: (data.steps as { create: unknown[] }).create,
    }),
  );
  const prisma = { approvalCase: { updateMany, create } };
  const versionById = jest.fn(() =>
    Promise.resolve({
      levels: options.levels ?? [level('head'), level('exec')],
    }),
  );
  const emit = jest.fn(() => Promise.resolve());
  const notifications = {
    awaitingApproval: jest.fn(() => Promise.resolve()),
    approvalEdited: jest.fn(() => Promise.resolve()),
  };
  const flows = {
    load: jest.fn(() => Promise.resolve(flow)),
    moveV2: jest.fn(() => Promise.resolve(null)),
    announceV2: jest.fn(() => Promise.resolve()),
  };
  const service = new ApprovalsService(
    {} as never,
    {} as never,
    { versionById } as never,
    { orgUnitIdOf: jest.fn(() => Promise.resolve('ou-1')) } as never,
    {} as never,
    notifications as never,
    { emit } as never,
    { record: jest.fn(() => Promise.resolve()) } as never,
    {} as never,
    flows as never,
    {} as never,
  );
  // Who holds a level is the org chart's answer and has its own specs.
  jest
    .spyOn(
      service as unknown as {
        resolveLevels: (
          levels: { value: string; skipped?: boolean }[],
        ) => Promise<unknown[]>;
      },
      'resolveLevels',
    )
    .mockImplementation((levels) =>
      Promise.resolve(
        levels.map((one) => ({
          position: one.value,
          userId: options.holds === false ? null : one.value,
          candidateUserIds: options.holds === false ? [] : [one.value],
          skipReason: one.skipped ? 'เงื่อนไขไม่ตรง' : null,
        })),
      ),
    );
  return {
    service,
    prisma: prisma as never,
    updateMany,
    create,
    versionById,
    emit,
    notifications,
    flows,
  };
}

describe('an edit while an approval waits (29 ธ.ค. 2569)', () => {
  it('asks the same ladder again from its first level, even when that level had approved', async () => {
    const { service, prisma, versionById, create } = serviceWith();

    const plan = await service.planNewRound(request(), round(headApproved), {
      amount: 100,
    });
    const opened = await service.openRound(prisma, plan!, actor);

    // The version the request was submitted under, not the one published since.
    expect(versionById).toHaveBeenCalledWith('matrix-v3', OSD);
    expect(plan).toMatchObject({ restarted: true, moveTo: null });
    expect(opened).toMatchObject({
      requestId: 'req-1',
      subjectType: 'request:DSC:pre',
      snapshotVersion: 2,
      matrixVersion: 3,
      currentStep: 1,
      payload: { amount: 100 },
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('does not call it a restart when nobody had answered', async () => {
    const { service } = serviceWith();
    expect(await service.planNewRound(request(), round(), {})).toMatchObject({
      restarted: false,
    });
  });

  it('takes a v2 request back to its first approval step when it had passed it', async () => {
    const { service, prisma, flows, create } = serviceWith();
    const waiting = round({
      subjectType: 'request:DSC:step:EXEC',
      matrixId: null,
      steps: [
        { stepNo: 1, status: 'pending', votes: [], candidateUserIds: ['exec'] },
      ],
    });

    const plan = await service.planNewRound(request('EXEC'), waiting, {});
    await service.openRound(prisma, plan!, actor);

    expect(plan).toMatchObject({ restarted: true, moveTo: 'HEAD' });
    expect(flows.moveV2).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ id: 'req-1' }),
      flow,
      'EXEC',
      'HEAD',
      'backward',
      actor,
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subjectType: 'request:DSC:step:HEAD',
        }) as unknown,
      }),
    );
  });

  it('stays on the step when a v2 request still waits on its first approval', async () => {
    const { service, prisma, flows } = serviceWith();
    const plan = await service.planNewRound(
      request('HEAD'),
      round({ subjectType: 'request:DSC:step:HEAD' }),
      {},
    );
    await service.openRound(prisma, plan!, actor);

    expect(plan).toMatchObject({ restarted: false, moveTo: null });
    expect(flows.moveV2).not.toHaveBeenCalled();
  });

  it.each([
    [
      'nobody holds the first level',
      { holds: false },
      'ORG_SUPERVISOR_MISSING',
    ],
    [
      'the new answers skip every level',
      {
        levels: [level('head', { condition: OVER_LIMIT, skipped: true })],
      },
      'VALIDATION_FAILED',
    ],
  ])('refuses the edit when %s', async (_case, options, code) => {
    const { service } = serviceWith(options);
    await expect(
      service.planNewRound(request(), round(), {}),
    ).rejects.toMatchObject({ code });
  });

  it('says beforehand whether an edit makes somebody approve again', async () => {
    const { service } = serviceWith();
    expect(await service.editRestarts(request(), round(), {})).toBe(false);
    expect(await service.editRestarts(request(), round(headApproved), {})).toBe(
      true,
    );
    expect(await service.editRestarts(request('HEAD'), round(), {})).toBe(
      false,
    );
    expect(await service.editRestarts(request('EXEC'), round(), {})).toBe(true);
  });

  it('leaves the round alone for a file, unless somebody had approved', async () => {
    const { service } = serviceWith();
    const only = { onlyIfApproved: true };

    expect(await service.planNewRound(request(), round(), {}, only)).toBeNull();
    expect(
      await service.planNewRound(request('HEAD'), round(), {}, only),
    ).toBeNull();
    expect(
      await service.planNewRound(request(), round(headApproved), {}, only),
    ).toMatchObject({ restarted: true });
    expect(
      await service.planNewRound(request('EXEC'), round(), {}, only),
    ).toMatchObject({ moveTo: 'HEAD' });
  });

  it('loses to an approver who decided first', async () => {
    const { service, prisma, updateMany } = serviceWith({ claimed: 0 });

    await expect(
      service.claimRound(prisma, round(), null, actor),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: [{ field: 'status', reason: 'approval_decided' }],
    });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'case-1',
          companyId: OSD,
          status: 'pending',
          currentStep: 1,
        },
      }),
    );
  });

  it('tells the approver once, and starts the LINE workflow again', async () => {
    const { service, prisma, notifications, emit } = serviceWith();
    const before = round(headApproved);
    const plan = await service.planNewRound(request(), before, {});
    const opened = await service.openRound(prisma, plan!, actor);

    await service.announceRound(plan!, opened, actor, 'ผู้รับเงิน');

    expect(notifications.approvalEdited).toHaveBeenCalledWith(
      opened,
      { userId: REQUESTER, displayName: 'สมชาย' },
      'ผู้รับเงิน',
      { restartedFrom: before },
    );
    expect(notifications.awaitingApproval).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          case_id: 'case-2',
          request_id: 'req-1',
        }) as unknown,
      }),
    );
  });
});
