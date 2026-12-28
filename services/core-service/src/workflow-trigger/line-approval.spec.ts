import { AppError } from '@request-management/share';
import { assertValidLevels } from '../approvals/matrix-rules';
import { DOMAIN_EVENTS } from '../events/event-catalog';
import {
  LineApprovalDispatchService,
  whyNot,
} from './line-approval-dispatch.service';
import {
  EVENT_STARTED_KEYS,
  LINE_APPROVAL_EVENT,
  LINE_APPROVAL_VARIABLES,
  lineSummaryText,
  SUMMARY_MAX,
  startOf,
  TRIGGER_EVENT_KEYS,
  triggerProblems,
} from './workflow-trigger-rules';

/** อนุมัติผ่าน LINE (18 ธ.ค. 2569) — docs/plans/line-approval-via-workflow.md §2.4 */

const TRIGGER = '0d5b1f7e-3a3c-4d7b-9a51-2f6a1c0e9b11';
const STEP = 'b0b6c1a2-5d1e-4a43-8f0e-6a9d7c3e2f10';

function person(over: Record<string, unknown> = {}) {
  return {
    email: 'head@osd.co.th',
    displayName: 'หัวหน้า',
    lineUserId: 'U-head',
    lineApprovalEnabled: true,
    ...over,
  };
}

function setup(opts: {
  lineTrigger?: string | null;
  triggerActive?: boolean | null;
  candidates?: string[];
  people?: Record<string, ReturnType<typeof person>>;
  delegations?: { delegatorUserId: string; delegateUserId: string }[];
  caseFound?: boolean;
  neededByDate?: Date;
} = {}) {
  const rows = {
    currentStep: jest.fn(async () =>
      opts.caseFound === false
        ? null
        : {
            approvalCase: {
              id: 'case-1',
              companyId: 'osd',
              amount: null,
              currency: null,
              stepCount: 2,
            },
            step: {
              id: STEP,
              stepNo: 1,
              approverUserId: (opts.candidates ?? ['head'])[0] ?? null,
              candidateUserIds: opts.candidates ?? ['head'],
              lineWorkflowTriggerId:
                opts.lineTrigger === undefined ? TRIGGER : opts.lineTrigger,
            },
            request: {
              id: 'req-1',
              requestNo: 'REQ-OSD-FI06-0001',
              typeCode: 'FI06',
              requesterId: 'requester',
              formData: { purpose: 'ค่ารถ', account: '123-4' },
              neededByDate: opts.neededByDate ?? null,
              typeSnapshot: {
                name: 'เงินสดย่อย',
                formSchema: {
                  properties: {
                    purpose: { type: 'string', title: 'วัตถุประสงค์' },
                    needed_by: { type: 'string', title: 'วันที่ต้องการใช้เงิน' },
                    account: {
                      type: 'string',
                      title: 'เลขบัญชี',
                      'x-sensitive': true,
                    },
                  },
                },
              },
            },
          },
    ),
    trigger: jest.fn(async () =>
      opts.triggerActive === null
        ? null
        : { id: TRIGGER, active: opts.triggerActive ?? true },
    ),
    activeDelegations: jest.fn(async () => opts.delegations ?? []),
    people: jest.fn(
      async () =>
        new Map(
          Object.entries({
            requester: person({ displayName: 'ผู้ขอ', lineUserId: 'U-req' }),
            ...(opts.people ?? { head: person() }),
          }),
        ),
    ),
  };
  const starts = {
    createMany: jest.fn(async (args: { data: unknown[] }) => ({
      count: args.data.length,
    })),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const config = {
    get: jest.fn((key: string) =>
      key === 'line.publicUrl' ? 'https://ctd.osd.co.th/' : undefined,
    ),
  };
  const events = { on: jest.fn() };
  const service = new LineApprovalDispatchService(
    rows as never,
    starts as never,
    events as never,
    audit as never,
    config as never,
  );
  return { service, rows, starts, audit, events };
}

const payload = {
  company_id: 'osd',
  case_id: 'case-1',
  request_id: 'req-1',
  step: 1,
  approver_id: 'head',
};

describe('LINE approval — the trigger kind', () => {
  it('is a trigger kind an admin can add, but no domain event starts it', () => {
    expect(TRIGGER_EVENT_KEYS).toContain(LINE_APPROVAL_EVENT);
    expect(EVENT_STARTED_KEYS).not.toContain(LINE_APPROVAL_EVENT);
    expect(EVENT_STARTED_KEYS).toContain('request.submitted');
  });

  it('takes no type filter', () => {
    expect(
      triggerProblems({ eventKey: LINE_APPROVAL_EVENT, typeCodes: ['FI06'] }),
    ).toEqual([expect.objectContaining({ field: 'type_codes' })]);
  });

  it('one start per step per person, every variable sent, "-" for none', () => {
    const start = startOf({
      name: LINE_APPROVAL_EVENT as never,
      payload: {
        approvalStepId: STEP,
        approverUserId: 'head',
        requestNo: null,
      } as never,
    });
    expect(start?.resourceType).toBe('approval_step');
    expect(start?.resourceId).toBe(`${STEP}:head`);
    expect(Object.keys(start?.variables ?? {})).toEqual([
      ...LINE_APPROVAL_VARIABLES,
    ]);
    expect(start?.variables.requestNo).toBe('-');
  });
});

describe('LINE approval — the card summary', () => {
  const fields = [
    { key: 'purpose', label: 'วัตถุประสงค์', type: 'text' },
    { key: 'account', label: 'เลขบัญชี', type: 'text', sensitive: true },
    { key: 'items', label: 'รายการ', type: 'table' },
    { key: 'urgent', label: 'ด่วน', type: 'boolean', trueLabel: 'ด่วน' },
    { key: 'blank', label: 'ว่าง', type: 'text' },
  ];

  it('label: value per answered field; a sensitive field never leaves', () => {
    expect(
      lineSummaryText(fields, {
        purpose: 'ค่ารถ\n ไปลูกค้า',
        account: '123-4',
        items: [{}, {}],
        urgent: true,
      }),
    ).toBe('วัตถุประสงค์: ค่ารถ ไปลูกค้า\nรายการ: 2 รายการ\nด่วน: ด่วน');
  });

  it('is capped', () => {
    const text = lineSummaryText(fields, { purpose: 'ก'.repeat(5000) });
    expect(text.length).toBe(SUMMARY_MAX);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('LINE approval — the level option', () => {
  it('accepts a level that names a workflow', () => {
    expect(() =>
      assertValidLevels([
        { type: 'supervisor', up: 1, line: { workflowTriggerId: TRIGGER } },
      ]),
    ).not.toThrow();
  });

  it('refuses a tick with no workflow chosen', () => {
    expect(() =>
      assertValidLevels([{ type: 'supervisor', up: 1, line: {} }]),
    ).toThrow(AppError);
    expect(() =>
      assertValidLevels([
        { type: 'supervisor', up: 1, line: { workflowTriggerId: 'x' } },
      ]),
    ).toThrow(AppError);
  });
});

describe('LINE approval — who gets a card (plan §2.4, one test per row)', () => {
  it('listens to approval.step.pending', () => {
    const { service, events } = setup();
    service.onModuleInit();
    expect(events.on).toHaveBeenCalledWith(
      DOMAIN_EVENTS.approvalStepPending,
      expect.any(Function),
    );
  });

  it('linked, switch on, level ticked → one card with the request in it', async () => {
    const { service, starts } = setup();
    expect(await service.enqueue(payload)).toBe(1);
    const [row] = (starts.createMany.mock.calls[0][0] as { data: never[] })
      .data as {
      triggerId: string;
      eventKey: string;
      resourceType: string;
      resourceId: string;
      variables: Record<string, string>;
    }[];
    expect(row).toMatchObject({
      triggerId: TRIGGER,
      eventKey: LINE_APPROVAL_EVENT,
      resourceType: 'approval_step',
      resourceId: `${STEP}:head`,
    });
    expect(row.variables).toMatchObject({
      requestId: 'req-1',
      requestNo: 'REQ-OSD-FI06-0001',
      typeName: 'เงินสดย่อย',
      approvalStepId: STEP,
      stepNo: '1',
      stepCount: '2',
      approverEmail: 'head@osd.co.th',
      approverLineUserId: 'U-head',
      onBehalfOfName: '-',
      requesterName: 'ผู้ขอ',
      summaryText: 'วัตถุประสงค์: ค่ารถ',
      amountText: '-',
      webUrl: 'https://ctd.osd.co.th/pages/requests/req-1',
    });
  });

  it('the card still names the day it is needed, now the request’s own (28 ธ.ค. 2569)', async () => {
    const { service, starts } = setup({
      neededByDate: new Date('2027-01-10T00:00:00.000Z'),
    });
    await service.enqueue(payload);
    const { data } = starts.createMany.mock.calls[0][0] as {
      data: { variables: { summaryText: string } }[];
    };
    expect(data[0].variables.summaryText).toContain(
      'วันที่ต้องการใช้เงิน: 2027-01-10',
    );
  });

  it('level not ticked → nothing, and nothing in audit', async () => {
    const { service, starts, audit } = setup({ lineTrigger: null });
    expect(await service.enqueue(payload)).toBe(0);
    expect(starts.createMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('case no longer pending → nothing', async () => {
    const { service, starts } = setup({ caseFound: false });
    expect(await service.enqueue(payload)).toBe(0);
    expect(starts.createMany).not.toHaveBeenCalled();
  });

  it('trigger switched off → nothing, reason in audit', async () => {
    const { service, starts, audit } = setup({ triggerActive: false });
    expect(await service.enqueue(payload)).toBe(0);
    expect(starts.createMany).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'approval.line.skipped',
        after: { userId: 'head', reason: 'trigger_inactive' },
      }),
    );
  });

  it('approver has not linked LINE → no card, reason in audit', async () => {
    const { service, starts, audit } = setup({
      people: { head: person({ lineUserId: null }) },
    });
    expect(await service.enqueue(payload)).toBe(0);
    expect(starts.createMany).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        after: { userId: 'head', reason: 'line_not_linked' },
      }),
    );
  });

  it('approver turned LINE approval off → no card, reason in audit', async () => {
    const { service, audit } = setup({
      people: { head: person({ lineApprovalEnabled: false }) },
    });
    expect(await service.enqueue(payload)).toBe(0);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        after: { userId: 'head', reason: 'line_turned_off' },
      }),
    );
  });

  it('several approvers: each qualifying one gets their own card', async () => {
    const { service, starts } = setup({
      candidates: ['a', 'b', 'c'],
      people: {
        a: person({ lineUserId: 'U-a' }),
        b: person({ lineUserId: null }),
        c: person({ lineUserId: 'U-c' }),
      },
    });
    expect(await service.enqueue(payload)).toBe(2);
    const ids = (
      starts.createMany.mock.calls[0][0] as { data: { resourceId: string }[] }
    ).data.map((row) => row.resourceId);
    expect(ids).toEqual([`${STEP}:a`, `${STEP}:c`]);
  });

  it('a delegate covering an approver gets a card too, naming who they stand in for (Q4)', async () => {
    const { service, starts } = setup({
      delegations: [{ delegatorUserId: 'head', delegateUserId: 'deputy' }],
      people: {
        head: person({ displayName: 'หัวหน้า' }),
        deputy: person({
          email: 'deputy@osd.co.th',
          displayName: 'รองหัวหน้า',
          lineUserId: 'U-deputy',
        }),
      },
    });
    expect(await service.enqueue(payload)).toBe(2);
    const data = (
      starts.createMany.mock.calls[0][0] as {
        data: { resourceId: string; variables: Record<string, string> }[];
      }
    ).data;
    expect(data[1].resourceId).toBe(`${STEP}:deputy`);
    expect(data[1].variables).toMatchObject({
      approverEmail: 'deputy@osd.co.th',
      onBehalfOfName: 'หัวหน้า',
    });
  });

  it('the requester never gets a card for their own request', async () => {
    const { service, starts } = setup({
      candidates: ['requester'],
      people: { requester: person() },
    });
    expect(await service.enqueue(payload)).toBe(0);
    expect(starts.createMany).not.toHaveBeenCalled();
  });

  it('the same step announced twice is one card (skipDuplicates on the unique key)', async () => {
    const { service, starts } = setup();
    await service.enqueue(payload);
    expect(starts.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
  });
});

describe('LINE approval — whyNot', () => {
  it.each([
    [undefined, 'line_not_linked'],
    [{ email: 'a@x', lineUserId: null, lineApprovalEnabled: true }, 'line_not_linked'],
    [{ email: 'a@x', lineUserId: 'U', lineApprovalEnabled: false }, 'line_turned_off'],
    [{ email: null, lineUserId: 'U', lineApprovalEnabled: true }, 'no_email'],
    [{ email: 'a@x', lineUserId: 'U', lineApprovalEnabled: true }, null],
  ])('%j → %s', (input, expected) => {
    expect(whyNot(input as never)).toBe(expected);
  });
});
