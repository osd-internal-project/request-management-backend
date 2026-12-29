import type { Principal } from '@request-management/share';
import { ApprovalsService } from './approvals.service';

const OSD = 'company-osd';

function deciding(
  subjectType: string,
  requestStatusAfter: string,
  holding: { receiverUserId?: string; assigneeUserId?: string } = {},
  rules: { slaRules?: number; flowV2?: boolean } = {},
) {
  const sla = {
    landedOn: jest.fn(() => Promise.resolve()),
    stop: jest.fn(() => Promise.resolve()),
    resume: jest.fn(() => Promise.resolve()),
    pause: jest.fn(() => Promise.resolve()),
    dueAfter: jest.fn(() => Promise.resolve(null)),
  };
  const prisma = {
    approvalCase: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          id: 'case-1',
          companyId: OSD,
          status: 'pending',
          currentStep: 1,
          subjectType,
          requestId: 'req-1',
          createdBy: 'user-requester',
          steps: [
            {
              id: 'step-1',
              stepNo: 1,
              status: 'pending',
              candidateUserIds: ['user-a'],
              approverUserId: 'user-a',
              mode: 'any',
              noteRequired: 'always',
            },
          ],
          request: {
            requesterId: 'user-requester',
            receiverUserId: holding.receiverUserId ?? null,
            assigneeUserId: holding.assigneeUserId ?? null,
            requesterOrgUnitId: null,
            receiverOrgUnitId: null,
            typeCode: 'IT',
            requestNo: 'OSD-IT-1',
            status: 'pending_approval',
            slaRules: rules.slaRules ?? null,
          },
        }),
      ),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve({ id: 'case-1', status: 'approved', steps: [] }),
      ),
    },
    approvalStep: { update: jest.fn(() => Promise.resolve({})) },
    approvalVote: { create: jest.fn(() => Promise.resolve({})) },
    request: {
      update: jest.fn(() => Promise.resolve({})),
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve({ status: requestStatusAfter }),
      ),
    },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    requestEvent: {
      findFirst: jest.fn(() => Promise.resolve(null)),
      create: jest.fn(() => Promise.resolve({})),
    },
  };
  const service = new ApprovalsService(
    { countWhere: () => Promise.resolve(0) } as never,
    { findActiveFor: jest.fn(() => Promise.resolve(null)) } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      decisionMade: jest.fn(() => Promise.resolve()),
      requestHandedOver: jest.fn(() => Promise.resolve()),
    } as never,
    { emit: jest.fn(() => Promise.resolve()) } as never,
    { record: jest.fn(() => Promise.resolve()) } as never,
    {
      execute: jest.fn((work: (client: unknown) => unknown) => work(prisma)),
    } as never,
    {
      advanceAfterApproval: jest.fn(() => Promise.resolve()),
      schemaVersionOf: jest.fn(() => Promise.resolve(rules.flowV2 ? 2 : 1)),
      afterDecisionV2: jest.fn(() => Promise.resolve(null)),
      announceV2: jest.fn(() => Promise.resolve()),
    } as never,
    sla as never,
  );
  const approver = {
    userId: 'user-a',
    activeCompanyId: OSD,
    permissions: ['approval.decide'],
  };
  return { service, sla, prisma, approver: approver as unknown as Principal };
}

describe('SUP-01: the team clock around an approval', () => {
  it('stops, judged, when the result is accepted after the work', async () => {
    const { service, sla, approver } = deciding('request:IT', 'approved');

    await service.decide(
      'case-1',
      { decision: 'approve', note: 'ok' },
      approver,
    );

    expect(sla.stop).toHaveBeenCalledWith(expect.anything(), 'req-1', 'met');
  });

  it('resumes when the work is sent back to the team, so the rework is timed', async () => {
    const { service, sla, approver } = deciding('request:IT', 'in_progress');

    await service.decide(
      'case-1',
      { decision: 'return', note: 'fix' },
      approver,
    );

    expect(sla.resume).toHaveBeenCalledWith(expect.anything(), 'req-1');
    expect(sla.stop).not.toHaveBeenCalled();
  });

  it('cancels the clock when the request is refused before any work', async () => {
    const { service, sla, approver } = deciding('request:IT:pre', 'rejected');

    await service.decide(
      'case-1',
      { decision: 'reject', note: 'no' },
      approver,
    );

    expect(sla.stop).toHaveBeenCalledWith(
      expect.anything(),
      'req-1',
      'cancelled',
    );
  });

  it('leaves a pre-work approval alone — the clock starts at assignment', async () => {
    const { service, sla, approver } = deciding('request:IT:pre', 'submitted');

    await service.decide(
      'case-1',
      { decision: 'approve', note: 'ok' },
      approver,
    );

    expect(sla.stop).not.toHaveBeenCalled();
    expect(sla.resume).not.toHaveBeenCalled();
  });
});

describe('the clock after a decision, since 28 ธ.ค. 2569', () => {
  const NEW = { slaRules: 2 };
  const returned = { decision: 'return', note: 'fix' } as const;
  const approved = { decision: 'approve', note: 'ok' } as const;

  it('G4: sent back before the work, it stops while the requester has it', async () => {
    const { service, sla, approver } = deciding(
      'request:IT:pre',
      'returned',
      {},
      NEW,
    );

    await service.decide('case-1', returned, approver);

    expect(sla.landedOn).toHaveBeenCalledWith(
      expect.anything(),
      'req-1',
      'returned',
    );
  });

  it.each([
    ['G3: approved into a work step', approved, 'in_progress'],
    ['ข้อ 9: approved into the requester’s last step', approved, 'approved'],
    ['ข้อ 9: sent back to the requester', returned, 'returned'],
  ])('v2, %s', async (_name, decision, status) => {
    const { service, sla, approver } = deciding(
      'request:IT:step:HEAD',
      status,
      {},
      { ...NEW, flowV2: true },
    );

    await service.decide('case-1', decision, approver);

    expect(sla.landedOn).toHaveBeenCalledWith(
      expect.anything(),
      'req-1',
      status,
    );
  });

  it.each([
    [
      'sent back before the work',
      'request:IT:pre',
      returned,
      'returned',
      false,
    ],
    [
      'v2, into a work step',
      'request:IT:step:HEAD',
      approved,
      'in_progress',
      true,
    ],
    ['v2, sent back', 'request:IT:step:HEAD', returned, 'returned', true],
  ])(
    'a request from before is left alone: %s',
    async (_name, subject, decision, status, flowV2) => {
      const { service, sla, approver } = deciding(
        subject,
        status,
        {},
        { flowV2 },
      );

      await service.decide('case-1', decision, approver);

      for (const call of Object.values(sla)) {
        expect(call).not.toHaveBeenCalled();
      }
    },
  );
});

describe('v2: an approval step whose every level is skipped', () => {
  const skipThrough = async (slaRules: number | null) => {
    const { service, sla, prisma, approver } = deciding('', 'in_progress');
    prisma.request.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'req-1',
      typeCode: 'IT',
      flowVersionId: 'flow-1',
      currentStepCode: 'HEAD',
      slaRules,
    } as never);
    const inner = service as unknown as {
      flows: { load: jest.Mock };
      openCaseWithLevels: jest.Mock;
    };
    inner.flows.load = jest.fn(() =>
      Promise.resolve({
        steps: [{ code: 'HEAD', scopeStatus: 'pending_approval' }],
      }),
    );
    inner.openCaseWithLevels = jest.fn(() =>
      Promise.resolve({ status: 'approved' }),
    );
    await service.openStepCaseV2('req-1', approver);
    return sla;
  };

  it('starts the clock of the work step it falls through to (G3)', async () => {
    const sla = await skipThrough(2);

    expect(sla.landedOn).toHaveBeenCalledWith(
      expect.anything(),
      'req-1',
      'in_progress',
    );
  });

  it('leaves a request from before alone', async () => {
    expect((await skipThrough(null)).landedOn).not.toHaveBeenCalled();
  });
});

describe('permission granted: who receives the request (23 ธ.ค. 2569)', () => {
  const grant = async (holding: {
    receiverUserId?: string;
    assigneeUserId?: string;
  }) => {
    const { service, prisma, approver } = deciding(
      'request:IT:pre',
      'submitted',
      holding,
    );
    await service.decide(
      'case-1',
      { decision: 'approve', note: 'ok' },
      approver,
    );
    return prisma.request.update;
  };

  it('is the person it was handed to while it waited', async () => {
    expect(
      await grant({ receiverUserId: 'user-r', assigneeUserId: 'user-w' }),
    ).toHaveBeenCalledWith({
      where: { id: 'req-1' },
      data: {
        status: 'submitted',
        receiverUserId: 'user-w',
        updatedBy: 'user-a',
      },
    });
  });

  it('is unchanged when nobody handed it on', async () => {
    expect(await grant({ receiverUserId: 'user-r' })).toHaveBeenCalledWith({
      where: { id: 'req-1' },
      data: { status: 'submitted', updatedBy: 'user-a' },
    });
  });
});
