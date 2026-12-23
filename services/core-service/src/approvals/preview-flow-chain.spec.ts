import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError, PolicyGuard } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import type { MatrixLevel } from '../access/access.service';

const OSD = 'company-osd';
const FI05 = 'type-fi05';

const REQUESTER = 'user-requester';
const RECEIVER = 'user-receiver';
const REQUESTER_BOSS = 'user-requester-boss';
const RECEIVER_BOSS = 'user-receiver-boss';
const FINANCE_HEAD = 'user-finance-head';
const OUTSIDER = 'user-outsider';

const REQUESTER_UNIT = 'unit-rnd';
const RECEIVER_UNIT = 'unit-accounting';
const FINANCE_UNIT = 'unit-fac';

/**
 * APV-02 on a v2 flow. The ladders of such a type sit on the flow's steps, and
 * หน้าที่ 3 asked the matrix instead: FI05 — head, then executive — previewed
 * as the one level its unused `:pre` matrix held (16 Dec 2026). These tests
 * hold the preview to the steps the request will actually stand on.
 */
function principal(permissions = ['request.create']): Principal {
  return {
    userId: REQUESTER,
    username: REQUESTER,
    activeCompanyId: OSD,
    permissions,
    scopedByPermission: {},
    // Only the fields this path reads.
  } as unknown as Principal;
}

interface StepSeed {
  code: string;
  name: string;
  scopeStatus: string;
  approvalLevels?: MatrixLevel[] | null;
}

/** A published flow row, as `RequestFlowRepository.findLatest` hands it back. */
function flowRow(steps: StepSeed[], schemaVersion = 2) {
  return {
    id: 'flow-1',
    schemaVersion,
    steps: steps.map((step, index) => ({
      code: step.code,
      name: step.name,
      sortOrder: index + 1,
      formSchema: null,
      subRequestTypes: [],
      requiresApproval: false,
      assigneeRule: null,
      slaHours: null,
      scopeStatus: step.scopeStatus,
      receiverRule: null,
      returnToStepCode: null,
      approvalLevels: step.approvalLevels ?? null,
      requiredDocs: [],
    })),
    transitions: [],
  };
}

/** FI05 as file 19 publishes it: the head, then whoever heads finance. */
const FI05_STEPS: StepSeed[] = [
  { code: 'REQUEST', name: 'ขอเบิกเงินทดรอง', scopeStatus: 'draft' },
  {
    code: 'HEAD',
    name: 'หัวหน้างานอนุมัติ',
    scopeStatus: 'pending_approval',
    approvalLevels: [{ type: 'supervisor', up: 1, chartOf: 'requester' }],
  },
  {
    code: 'EXEC',
    name: 'ผู้บริหารอนุมัติ',
    scopeStatus: 'pending_approval',
    approvalLevels: [{ type: 'org', orgUnitIds: [FINANCE_UNIT] }],
  },
  { code: 'RECEIVE', name: 'บัญชีรับเรื่อง', scopeStatus: 'submitted' },
  { code: 'DISBURSE', name: 'ดำเนินการเบิก', scopeStatus: 'in_progress' },
  { code: 'DONE', name: 'ปิดรายการ', scopeStatus: 'approved' },
];

const UNIT_OF: Record<string, string> = {
  [REQUESTER]: REQUESTER_UNIT,
  [RECEIVER]: RECEIVER_UNIT,
};

const HEAD_OF: Record<string, string> = {
  [REQUESTER_UNIT]: REQUESTER_BOSS,
  [RECEIVER_UNIT]: RECEIVER_BOSS,
  [FINANCE_UNIT]: FINANCE_HEAD,
};

const DIRECTORY: Record<string, string> = {
  [REQUESTER_BOSS]: 'ชนกุล ค.',
  [RECEIVER_BOSS]: 'หัวหน้าบัญชี',
  [FINANCE_HEAD]: 'หัวหน้าฝ่ายการเงิน',
};

function serviceWith(
  row: ReturnType<typeof flowRow> | null,
  /** Units that have nobody at their head. */
  vacant: string[] = [],
) {
  const flows = {
    latestFor: jest.fn((companyId: string, typeId: string) =>
      Promise.resolve(companyId === OSD && typeId === FI05 ? row : null),
    ),
  };

  const access = {
    orgUnitIdOf: jest.fn((userId: string) =>
      Promise.resolve(UNIT_OF[userId] ?? null),
    ),
    approverCandidatesOf: jest.fn(
      (level: MatrixLevel, subject: { orgUnitId: string | null }) => {
        const units =
          level.type === 'org' ? level.orgUnitIds : [subject.orgUnitId ?? ''];

        return Promise.resolve(
          units
            .filter((unit) => !vacant.includes(unit))
            .flatMap((unit) => (HEAD_OF[unit] ? [HEAD_OF[unit]] : [])),
        );
      },
    ),
    assertChartOwnerInCompany: jest.fn((userId: string) =>
      userId === OUTSIDER
        ? Promise.reject(
            new AppError(
              'VALIDATION_FAILED',
              'ผู้รับที่เลือกไม่ได้อยู่ในบริษัทนี้',
            ),
          )
        : Promise.resolve(),
    ),
    displayNamesOf: jest.fn((ids: readonly string[]) =>
      Promise.resolve(
        new Map(
          ids.filter((id) => id in DIRECTORY).map((id) => [id, DIRECTORY[id]]),
        ),
      ),
    ),
  };

  const service = new ApprovalsService(
    {} as never, // cases
    {} as never, // delegations
    {} as never, // matrix
    access as never,
    {} as never, // context
    {} as never, // notifications
    {} as never, // domainEvents
    {} as never, // audit
    {} as never, // transactions
    flows as never,
    {} as never, // sla
  );

  return { service, access, flows };
}

async function refused(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }

  throw new Error('expected the preview to be refused');
}

describe('APV-02 preview on a v2 flow — the steps, not the matrix', () => {
  /** The reported defect: two approval steps, one shown. */
  it('lists every approval step of the flow, in flow order', async () => {
    const { service } = serviceWith(flowRow(FI05_STEPS));

    const preview = await service.previewFlowChain(
      { request_type_id: FI05 },
      principal(),
    );

    expect(preview.flow_v2).toBe(true);
    expect(preview.before_work.map((step) => step.step_code)).toEqual([
      'HEAD',
      'EXEC',
    ]);
    expect(preview.before_work.map((step) => step.step_no)).toEqual([1, 2]);
    expect(preview.after_work).toEqual([]);
  });

  it('names who decides each step and the step it belongs to', async () => {
    const { service } = serviceWith(flowRow(FI05_STEPS));

    const { before_work: steps } = await service.previewFlowChain(
      { request_type_id: FI05 },
      principal(),
    );

    expect(steps[0]).toMatchObject({
      step_name: 'หัวหน้างานอนุมัติ',
      position: 'supervisor:1',
      user_id: REQUESTER_BOSS,
      display_name: 'ชนกุล ค.',
    });
    expect(steps[1]).toMatchObject({
      step_name: 'ผู้บริหารอนุมัติ',
      position: 'org',
      user_id: FINANCE_HEAD,
      display_name: 'หัวหน้าฝ่ายการเงิน',
    });
  });

  it('puts an approval step that follows the work under after_work', async () => {
    const { service } = serviceWith(
      flowRow([
        { code: 'REQUEST', name: 'ขอ', scopeStatus: 'draft' },
        { code: 'WORK', name: 'ทำงาน', scopeStatus: 'in_progress' },
        {
          code: 'CHECK',
          name: 'ตรวจผลงาน',
          scopeStatus: 'pending_approval',
          approvalLevels: [{ type: 'supervisor', up: 1, chartOf: 'worker' }],
        },
      ]),
    );

    const preview = await service.previewFlowChain(
      { request_type_id: FI05, receiver_user_id: RECEIVER },
      principal(),
    );

    expect(preview.before_work).toEqual([]);
    expect(preview.after_work).toHaveLength(1);
    // The worker's chart, not the requester's.
    expect(preview.after_work[0].user_id).toBe(RECEIVER_BOSS);
  });

  /** A configured level nobody fills is shown, because the request will stall on it. */
  it('keeps a level with no holder instead of dropping it', async () => {
    const { service } = serviceWith(flowRow(FI05_STEPS), [FINANCE_UNIT]);

    const { before_work: steps } = await service.previewFlowChain(
      { request_type_id: FI05 },
      principal(),
    );

    expect(steps).toHaveLength(2);
    expect(steps[1]).toMatchObject({
      step_code: 'EXEC',
      user_id: null,
      display_name: null,
      candidate_user_ids: [],
    });
  });
});

describe('APV-02 preview on a v2 flow — when there is nothing to show', () => {
  it('answers flow_v2: false for a type still on the fixed lifecycle', async () => {
    const { service, access } = serviceWith(null);

    const preview = await service.previewFlowChain(
      { request_type_id: FI05 },
      principal(),
    );

    expect(preview).toEqual({
      flow_v2: false,
      before_work: [],
      after_work: [],
    });
    expect(access.approverCandidatesOf).not.toHaveBeenCalled();
  });

  it('answers flow_v2: false for a v1 flow, which the matrices still route', async () => {
    const { service } = serviceWith(flowRow(FI05_STEPS, 1));

    const preview = await service.previewFlowChain(
      { request_type_id: FI05 },
      principal(),
    );

    expect(preview.flow_v2).toBe(false);
  });

  /** SCOPE-03: the flow is looked up under the caller's company only. */
  it('does not read a flow published in another company', async () => {
    const { service, flows } = serviceWith(flowRow(FI05_STEPS));

    const preview = await service.previewFlowChain(
      { request_type_id: FI05 },
      { ...principal(), activeCompanyId: 'company-other' },
    );

    expect(flows.latestFor).toHaveBeenCalledWith('company-other', FI05);
    expect(preview.flow_v2).toBe(false);
  });

  it('refuses a receiver from another company (SCOPE-03)', async () => {
    const { service } = serviceWith(flowRow(FI05_STEPS));

    const error = await refused(
      service.previewFlowChain(
        { request_type_id: FI05, receiver_user_id: OUTSIDER },
        principal(),
      ),
    );

    expect(error.code).toBe('VALIDATION_FAILED');
  });
});

describe('APV-02 preview on a v2 flow — who may ask', () => {
  function guard(permissions: string[]): () => boolean {
    const handler = Object.getOwnPropertyDescriptor(
      ApprovalsController.prototype,
      'previewFlow',
    )?.value as object;
    const context = {
      getHandler: () => handler,
      getClass: () => ApprovalsController,
      switchToHttp: () => ({
        getRequest: () => ({ principal: principal(permissions) }),
      }),
    } as unknown as ExecutionContext;

    return () => new PolicyGuard(new Reflector()).canActivate(context);
  }

  /** The person about to raise a request, as with `preview` — not an approver. */
  it('lets through whoever may raise a request', () => {
    expect(guard(['request.create'])()).toBe(true);
  });

  it('refuses a caller without request.create', () => {
    let error: unknown;
    try {
      guard(['approval.decide', 'request.read'])();
    } catch (thrown) {
      error = thrown;
    }

    expect(error).toMatchObject({ code: 'FORBIDDEN' });
  });
});
