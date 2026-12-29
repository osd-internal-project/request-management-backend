import type { RequestStatus } from '@prisma/client';
import { AppError } from '@request-management/share';
import { RequestsService } from './requests.service';

const OSD = 'company-osd';
const DONE_AT = new Date('2027-01-04T03:00:00Z');

const finished = (overrides: Record<string, unknown> = {}) => ({
  id: 'req-1',
  requestNo: 'OSD-EN-02-26120001',
  companyId: OSD,
  typeCode: 'EN-02',
  status: 'completed' as RequestStatus,
  slaRules: 2,
  completedAt: DONE_AT,
  requesterId: 'user-requester',
  receiverUserId: 'user-receiver',
  assigneeUserId: 'user-worker',
  stepHolderUserId: null,
  flowVersionId: null,
  currentStepCode: null,
  formData: {},
  stepFormData: {},
  attachments: [] as unknown[],
  requestType: {},
  ...overrides,
});

const onLastStep = (overrides: Record<string, unknown> = {}) =>
  finished({
    status: 'approved',
    flowVersionId: 'fv-1',
    flowVersion: { schemaVersion: 2 },
    currentStepCode: 'DONE',
    ...overrides,
  });

function serviceWith(
  options: {
    request?: ReturnType<typeof finished>;
    accepted?: boolean;
    hasMatrix?: boolean;
    /** Rows the conditional write found; 0 = somebody moved it first. */
    taken?: number;
    step?: Record<string, unknown>;
  } = {},
) {
  const row = options.request ?? finished();
  const updateMany = jest.fn((_args: unknown) =>
    Promise.resolve({ count: options.taken ?? 1 }),
  );
  const create = jest.fn((_args: { data: Record<string, unknown> }) =>
    Promise.resolve({}),
  );
  const prisma = {
    request: { updateMany },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    requestEvent: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          options.accepted === false ? null : { type: 'request.accepted' },
        ),
      ),
      create,
    },
  };
  const stop = jest.fn(() => Promise.resolve());
  const audit = jest.fn((_entry: unknown) => Promise.resolve());
  const finishV2 = jest.fn(() => Promise.resolve());
  const announceV2 = jest.fn(() => Promise.resolve());
  const requestProgress = jest.fn(() => Promise.resolve());

  const service = Object.assign(Object.create(RequestsService.prototype), {
    guards: new Map(),
    requests: { findWithType: jest.fn(() => Promise.resolve(row)) },
    approvals: {
      hasPublishedMatrix: jest.fn(() =>
        Promise.resolve(options.hasMatrix ?? false),
      ),
    },
    sla: { stop },
    audit: { record: audit },
    transactions: {
      execute: (work: (client: unknown) => unknown) => work(prisma),
    },
    flows: {
      load: jest.fn(() =>
        Promise.resolve({
          schemaVersion: 2,
          steps: [
            { code: 'WORK', name: 'ทำ', sortOrder: 1, scopeStatus: 'approved' },
            {
              code: 'DONE',
              name: 'ปิดรายการ',
              sortOrder: 2,
              scopeStatus: 'approved',
              formSchema: null,
              ...options.step,
            },
          ],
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
      finishV2,
      announceV2,
    },
    notifications: { requestProgress },
    logger: { warn: jest.fn() },
  }) as RequestsService;

  return {
    service,
    row,
    updateMany,
    events: () => create.mock.calls.map(([args]) => args.data),
    stop,
    audit,
    finishV2,
    announceV2,
    requestProgress,
  };
}

describe('ข้อ 3: the system closes finished work nobody answered', () => {
  it.each<RequestStatus>(['completed', 'approved'])(
    'closes a %s request as the system, on the status it was read at',
    async (status) => {
      const run = serviceWith({ request: finished({ status }) });

      await expect(
        run.service.closeUnanswered('req-1', run.row, 5),
      ).resolves.toBe(true);

      expect(run.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'req-1',
          companyId: OSD,
          status,
          currentStepCode: null,
          completedAt: DONE_AT,
        },
        data: {
          status: 'closed',
          closedAt: expect.any(Date),
          updatedBy: 'system',
        },
      });
      expect(run.events()).toEqual([
        expect.objectContaining({
          type: 'request.auto_closed',
          actorId: null,
          actorLabel: 'system',
          fromStatus: status,
          toStatus: 'closed',
          data: { reason: 'requester_silent', waited_days: 5 },
        }),
      ]);
      expect(run.audit).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'request.closed',
          actorId: null,
          actorUsername: 'system',
        }),
        expect.anything(),
      );
      expect(run.requestProgress).toHaveBeenCalledWith(
        'req-1',
        'auto_closed',
        null,
        '5',
      );
      // Judged when it was accepted, not when it was closed.
      expect(run.stop).not.toHaveBeenCalled();
    },
  );

  it('accepts first, as a requester’s close does, when nothing had', async () => {
    const run = serviceWith({ accepted: false });

    await run.service.closeUnanswered('req-1', run.row, 5);

    expect(run.events().map((event) => event.type)).toEqual([
      'request.accepted',
      'request.auto_closed',
    ]);
    expect(run.stop).toHaveBeenCalledWith(expect.anything(), 'req-1', 'met');
  });

  it('finishes the last step of a v2 flow and stops its clock', async () => {
    const run = serviceWith({ request: onLastStep() });

    await expect(
      run.service.closeUnanswered('req-1', run.row, 5),
    ).resolves.toBe(true);

    expect(run.finishV2).toHaveBeenCalledWith(
      expect.anything(),
      run.row,
      expect.objectContaining({ code: 'DONE' }),
      expect.objectContaining({ userId: 'system', isServiceAccount: true }),
    );
    expect(run.stop).toHaveBeenCalledWith(expect.anything(), 'req-1', 'met');
    expect(run.announceV2).toHaveBeenCalledTimes(1);
    expect(run.events().map((event) => event.type)).toEqual([
      'request.auto_closed',
    ]);
  });

  it.each([
    [
      'the step has a required document, attached or not',
      onLastStep({ attachments: [{ docCode: 'RECEIPT', deletedAt: null }] }),
      { requiredDocs: [{ code: 'RECEIPT', name: 'ใบเสร็จ', required: true }] },
    ],
    ['it is not the last step', onLastStep({ currentStepCode: 'WORK' }), {}],
    ['it was submitted before the rules', finished({ slaRules: null }), {}],
    ['it is still being worked on', finished({ status: 'in_progress' }), {}],
  ])('refuses when %s', async (_name, row, step) => {
    const run = serviceWith({ request: row, step });

    await expect(
      run.service.closeUnanswered('req-1', row, 5),
    ).rejects.toBeInstanceOf(AppError);
    expect(run.updateMany).not.toHaveBeenCalled();
    expect(run.requestProgress).not.toHaveBeenCalled();
  });

  it('asks the module holding the request, as the requester’s own close does', async () => {
    const run = serviceWith({ request: onLastStep() });
    const guard = jest.fn(() =>
      Promise.reject(new AppError('CONFLICT', 'ใบเบิกยังไม่ปิด')),
    );
    run.service.addGuard('advance', guard);

    await expect(
      run.service.closeUnanswered('req-1', run.row, 5),
    ).rejects.toThrow('ใบเบิกยังไม่ปิด');
    expect(guard).toHaveBeenCalledWith(run.row, {
      from: 'DONE',
      to: 'END',
      backward: false,
    });
    expect(run.finishV2).not.toHaveBeenCalled();
  });

  it('leaves alone one that moved since the sweep read it', async () => {
    const run = serviceWith();

    await expect(
      run.service.closeUnanswered(
        'req-1',
        { ...run.row, completedAt: new Date('2027-01-01T00:00:00Z') },
        5,
      ),
    ).resolves.toBe(false);
    expect(run.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['v1', finished()],
    ['v2', onLastStep()],
  ])(
    'writes nothing when somebody else gets the %s row first',
    async (_name, request) => {
      const run = serviceWith({ request, taken: 0 });

      await expect(
        run.service.closeUnanswered('req-1', request, 5),
      ).resolves.toBe(false);
      expect(run.events()).toEqual([]);
      expect(run.finishV2).not.toHaveBeenCalled();
      expect(run.requestProgress).not.toHaveBeenCalled();
    },
  );
});
