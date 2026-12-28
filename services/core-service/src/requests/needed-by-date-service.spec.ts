import type { AppError, Principal } from '@request-management/share';
import { withDisbursementBindings } from '../../../../libs/prisma/disbursement-flows';
import type { Flow } from './request-flow';
import { RequestRepository } from './request.repository';
import { SLA_RULES } from './request-rules';
import { RequestsService } from './requests.service';

/** วันที่ต้องการ through the service: plan §2, §2.1 (28 ธ.ค. 2569). */

const OSD = 'company-osd';
const REQUESTER = 'user-requester';
const RECEIVER = 'user-receiver';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const bangkok = (value: string) => new Date(`${value}+07:00`);

const PLAIN_FORM = {
  type: 'object',
  // Marked required on the type, as SOP_DOCREQ and PS01 have it.
  required: ['subject', 'needed_by_date'],
  properties: {
    subject: { type: 'string', title: 'เรื่อง' },
    needed_by_date: { type: 'string', format: 'date', title: 'วันที่ต้องการ' },
  },
};
/** FI05's form: the tag comes from the same function that builds the real one. */
const ADVANCE_FORM = withDisbursementBindings({
  type: 'object',
  required: ['purpose', 'needed_by'],
  properties: {
    purpose: { type: 'string', title: 'วัตถุประสงค์' },
    needed_by: {
      type: 'string',
      format: 'date',
      title: 'วันที่ต้องการใช้เงิน',
    },
  },
});

const actor = {
  userId: REQUESTER,
  displayName: REQUESTER,
  username: REQUESTER,
  orgUnitId: 'unit-1',
  activeCompanyId: OSD,
  companies: [],
  permissions: [],
  roles: [],
} as unknown as Principal;

function typeWith(formSchema: unknown, overrides = {}) {
  return {
    id: 'type-1',
    code: 'ANY',
    name: 'ประเภท',
    formSchema,
    requiredDocs: [],
    refRequired: false,
    receiverUserId: null,
    receiverOrgUnitId: null,
    subRequestTypes: [],
    slaCoverage: 'H8X5',
    ...overrides,
  };
}

function requestWith(overrides: Record<string, unknown> = {}) {
  return {
    id: 'req-1',
    requestNo: null,
    companyId: OSD,
    typeCode: 'ANY',
    requestTypeId: 'type-1',
    status: 'draft',
    requesterId: REQUESTER,
    receiverUserId: RECEIVER,
    assigneeUserId: null,
    receiverOrgUnitId: null,
    stepHolderUserId: null,
    severity: null,
    refType: null,
    refId: null,
    neededByDate: null,
    slaRules: null,
    formData: { subject: 'x' },
    stepFormData: {},
    flowVersionId: null,
    flowVersion: null,
    currentStepCode: null,
    attachments: [],
    requestType: typeWith(PLAIN_FORM),
    ...overrides,
  };
}

const V2_FLOW: Flow = {
  schemaVersion: 2,
  steps: [
    {
      code: 'REQUEST',
      name: 'ยื่น',
      sortOrder: 10,
      formSchema: ADVANCE_FORM,
      subRequestTypes: [],
      requiresApproval: false,
      scopeStatus: 'draft',
    },
    {
      code: 'HEAD',
      name: 'หัวหน้าอนุมัติ',
      sortOrder: 20,
      formSchema: null,
      subRequestTypes: [],
      requiresApproval: false,
      scopeStatus: 'pending_approval',
      returnToStepCode: 'REQUEST',
    },
  ],
  transitions: [
    {
      fromStepCode: 'REQUEST',
      toStepCode: 'HEAD',
      backward: false,
      condition: null,
      sortOrder: 0,
    },
  ],
} as unknown as Flow;

function harness(options: {
  request?: Record<string, unknown>;
  type?: Record<string, unknown>;
  latestFlow?: unknown;
  edits?: unknown[];
  workdayEnd?: number;
  flow?: Flow;
}) {
  const request = options.request ?? requestWith();
  const type = options.type ?? typeWith(PLAIN_FORM);
  const tx = {
    request: {
      update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...request, ...data }),
      ),
      findUniqueOrThrow: jest.fn(() => Promise.resolve(request)),
    },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    requestEvent: {
      findFirst: jest.fn(() => Promise.resolve(null)),
      create: jest.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve(args.data),
      ),
    },
  };
  const requests = {
    create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'req-1', ...data }),
    ),
    update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...request, ...data }),
    ),
    findWithType: jest.fn(() => Promise.resolve(request)),
    findDetail: jest.fn(() => Promise.resolve(request)),
    findReceiver: jest.fn((id: string) => Promise.resolve({ id })),
    maySeeWorkThrough: jest.fn(() => Promise.resolve(true)),
    requestNoTaken: jest.fn(() => Promise.resolve(false)),
    workdayEndMinuteOf: jest.fn(() =>
      Promise.resolve(options.workdayEnd ?? 1050),
    ),
    editsSinceSubmit: jest.fn(() => Promise.resolve(options.edits ?? [])),
  };
  const sla = {
    start: jest.fn(() => Promise.resolve()),
    isCaseType: jest.fn(() => Promise.resolve(false)),
  };
  const runNumbers = {
    issueUnused: jest.fn(() => Promise.resolve('REQ-OSD-ANY-0001')),
  };
  const flows = {
    latestFor: jest.fn(() => Promise.resolve(options.latestFlow ?? null)),
    load: jest.fn(() => Promise.resolve(options.flow ?? V2_FLOW)),
    moveV2: jest.fn(() => Promise.resolve(null)),
    announceV2: jest.fn(() => Promise.resolve()),
  };

  const service = new RequestsService(
    requests as never,
    {} as never,
    {} as never,
    { findFirst: jest.fn(() => Promise.resolve(type)) } as never,
    {
      unitOfMember: jest.fn(() => Promise.resolve('unit-1')),
      ancestorIdsOf: jest.fn(() => Promise.resolve([])),
    } as never,
    runNumbers as never,
    {
      assertRoutable: jest.fn(() => Promise.resolve()),
      conditionFieldsFor: jest.fn(() => Promise.resolve([])),
      openStepCaseV2: jest.fn(() => Promise.resolve()),
    } as never,
    sla as never,
    { requestEdited: jest.fn(() => Promise.resolve()) } as never,
    { emit: jest.fn(() => Promise.resolve()) } as never,
    { record: jest.fn(() => Promise.resolve()) } as never,
    {
      execute: (work: (client: unknown) => unknown) => work(tx),
    } as never,
    flows as never,
  );
  const spied = service as unknown as Record<
    string,
    (...args: unknown[]) => Promise<unknown>
  >;
  jest.spyOn(spied, 'requireType').mockResolvedValue(type);
  // Routing, hand-over news and sub-request names have their own specs.
  jest.spyOn(spied, 'routeForApproval').mockResolvedValue(null);
  jest.spyOn(spied, 'namedSubRequestTypes').mockResolvedValue([]);
  jest
    .spyOn(spied, 'announcingHandOver')
    .mockImplementation((...args: unknown[]) =>
      (args[3] as () => Promise<unknown>)(),
    );
  jest.spyOn(service, 'findOne').mockResolvedValue({} as never);

  const edits = () =>
    tx.requestEvent.create.mock.calls
      .map(([args]) => args.data)
      .filter((data) => data.type === 'request.edited');
  return { service, requests, tx, sla, runNumbers, flows, edits };
}

const submit = (h: ReturnType<typeof harness>) =>
  h.service.submit('req-1', actor, 'Bearer t');

const refused = (work: Promise<unknown>): Promise<AppError> =>
  work.then(
    () => {
      throw new Error('expected a refusal');
    },
    (error: AppError) => error,
  );

const PAST = {
  code: 'VALIDATION_FAILED',
  httpStatus: 422,
  details: [{ field: 'needed_by_date', reason: 'past' }],
};
const MISSING = {
  code: 'REQ_FIELD_MISSING',
  httpStatus: 422,
  details: [{ field: 'needed_by_date', reason: 'วันที่ต้องการ' }],
};

afterEach(() => jest.useRealTimers());

function at(instant: string) {
  jest.useFakeTimers({
    now: bangkok(instant),
    doNotFake: ['nextTick', 'setImmediate'],
  });
}

describe('creating a request with วันที่ต้องการ', () => {
  it.each([
    ['the new field', { needed_by_date: '2027-01-15' }, { subject: 'x' }],
    [
      'form_data.needed_by_date',
      {},
      { subject: 'x', needed_by_date: '2027-01-15' },
    ],
    ['form_data.needed_by', {}, { subject: 'x', needed_by: '2027-01-15' }],
  ])(
    'keeps %s in the column, never in formData',
    async (_name, body, form_data) => {
      const h = harness({});
      await h.service.create({ type_code: 'ANY', form_data, ...body }, actor);
      expect(h.requests.create.mock.calls[0][0].data).toMatchObject({
        neededByDate: day('2027-01-15'),
        formData: { subject: 'x' },
      });
      expect(
        Object.keys(h.requests.create.mock.calls[0][0].data.formData as object),
      ).toEqual(['subject']);
    },
  );

  it('saves an FI05 draft with no date', async () => {
    const h = harness({ type: typeWith(ADVANCE_FORM) });
    await h.service.create(
      { type_code: 'FI05', form_data: { purpose: 'x' } },
      actor,
    );
    expect(h.requests.create.mock.calls[0][0].data.neededByDate).toBeNull();
  });

  it('saves a draft whose day is over: only a submit refuses it', async () => {
    const h = harness({});
    await h.service.create(
      { type_code: 'ANY', needed_by_date: '2020-01-01' },
      actor,
    );
    expect(h.requests.create.mock.calls[0][0].data.neededByDate).toEqual(
      day('2020-01-01'),
    );
  });

  it('refuses a day that does not exist before writing anything', async () => {
    const h = harness({});
    const error = await refused(
      h.service.create(
        { type_code: 'ANY', needed_by_date: '2026-02-31' },
        actor,
      ),
    );
    expect(error).toMatchObject({
      code: 'VALIDATION_FAILED',
      httpStatus: 400,
      details: [expect.objectContaining({ field: 'needed_by_date' })],
    });
    expect(h.requests.create).not.toHaveBeenCalled();
  });

  it('REQ-10: a system that leaves it out gets null, one that sends the old name keeps its date', async () => {
    const machine = harness({});
    jest.spyOn(machine.service, 'submit').mockResolvedValue({} as never);
    const system = { ...actor, isServiceAccount: true };
    const body = {
      type_code: 'ANY',
      company_id: OSD,
      requester_user_id: REQUESTER,
    };
    await machine.service.createFromIntegration(
      { ...body, form_data: { subject: 'x' } },
      system,
      'Bearer t',
    );
    await machine.service.createFromIntegration(
      { ...body, form_data: { subject: 'x', needed_by: '2027-01-15' } },
      system,
      'Bearer t',
    );
    await machine.service.createFromIntegration(
      { ...body, needed_by_date: '2027-01-16' },
      system,
      'Bearer t',
    );
    const rows = machine.requests.create.mock.calls.map(([args]) => args.data);
    expect(rows.map((row) => row.neededByDate)).toEqual([
      null,
      day('2027-01-15'),
      day('2027-01-16'),
    ]);
    expect(rows[1].formData).toEqual({ subject: 'x' });
  });

  it('CD-66: a customer channel’s old name goes to the column too', async () => {
    const h = harness({});
    jest.spyOn(h.service, 'submit').mockResolvedValue({} as never);
    await h.service.createFromChannel(
      {
        companyId: OSD,
        channel: 'web_form',
        typeCode: 'ANY',
        requesterUserId: REQUESTER,
        formData: { subject: 'x', needed_by_date: '2027-01-15' },
        contact: { name: 'คุณเอ' },
      },
      actor,
      'Bearer t',
    );
    expect(h.requests.create.mock.calls[0][0].data).toMatchObject({
      neededByDate: day('2027-01-15'),
      formData: { subject: 'x' },
    });
  });
});

describe.each([
  ['the fixed lifecycle', {}],
  [
    'a v2 flow',
    {
      flowVersionId: 'flow-v2',
      flowVersion: { schemaVersion: 2 },
      currentStepCode: 'REQUEST',
    },
  ],
])('submitting on %s', (_name, flow) => {
  const advance = (overrides: Record<string, unknown> = {}) =>
    requestWith({
      formData: { purpose: 'x' },
      requestType: typeWith(ADVANCE_FORM),
      ...flow,
      ...overrides,
    });

  it('FI05 without a date is refused before a number is issued', async () => {
    const h = harness({ request: advance() });
    expect(await refused(submit(h))).toMatchObject(MISSING);
    expect(h.runNumbers.issueUnused).not.toHaveBeenCalled();
  });

  it('FI05 is refused too when the form holds a date that does not exist', async () => {
    const h = harness({
      request: advance({
        formData: { purpose: 'x', needed_by: '2026-02-31' },
      }),
    });
    expect(await refused(submit(h))).toMatchObject(MISSING);
  });

  it('goes through with a date to come, and hands the clock the row with it', async () => {
    at('2027-01-04T09:00:00');
    const h = harness({
      request: advance({ neededByDate: day('2027-01-15') }),
    });
    await submit(h);
    expect(h.sla.start).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        neededByDate: day('2027-01-15'),
        slaRules: SLA_RULES,
      }),
      expect.any(Date),
    );
    expect(h.requests.workdayEndMinuteOf).not.toHaveBeenCalled();
  });

  it('a draft from before the column takes its date from the form, which stays as it is', async () => {
    at('2027-01-04T09:00:00');
    const h = harness({
      request: advance({
        formData: { purpose: 'x', needed_by: '2027-01-15' },
      }),
    });
    await submit(h);
    const { data } = h.tx.request.update.mock.calls[0][0];
    expect(data.neededByDate).toEqual(day('2027-01-15'));
    expect(data).not.toHaveProperty('formData');
  });

  it('on the day itself: 17:29 is in time, 17:31 is not', async () => {
    const request = advance({ neededByDate: day('2027-01-15') });
    at('2027-01-15T17:29:00');
    await submit(harness({ request }));
    at('2027-01-15T17:31:00');
    const h = harness({ request });
    expect(await refused(submit(h))).toMatchObject(PAST);
    expect(h.runNumbers.issueUnused).not.toHaveBeenCalled();
  });

  it('the end of the day is the company’s own, and midnight for a 24x7 type', async () => {
    const request = advance({ neededByDate: day('2027-01-15') });
    at('2027-01-15T17:31:00');
    await submit(harness({ request, workdayEnd: 18 * 60 }));
    await submit(
      harness({
        request: {
          ...request,
          requestType: typeWith(ADVANCE_FORM, { slaCoverage: 'H24X7' }),
        },
      }),
    );
  });

  it('a resubmit may keep a day that is over, but not choose one', async () => {
    at('2027-01-18T09:00:00');
    const request = advance({
      status: Object.keys(flow).length ? 'draft' : 'returned',
      requestNo: 'REQ-OSD-ANY-0001',
      neededByDate: day('2027-01-15'),
    });
    const kept = harness({ request });
    await submit(kept);
    expect(kept.sla.start).not.toHaveBeenCalled();

    const changed = harness({
      request,
      edits: [
        {
          fields: [
            {
              field: 'needed_by_date',
              before: '2027-01-20',
              after: '2027-01-15',
            },
          ],
        },
      ],
    });
    expect(await refused(submit(changed))).toMatchObject(PAST);
  });
});

describe('a flow exit that tests the old name', () => {
  it('still reads the date, now that the form does not hold it', async () => {
    at('2027-01-04T09:00:00');
    const flow = {
      ...V2_FLOW,
      steps: [
        ...V2_FLOW.steps,
        { ...V2_FLOW.steps[1], code: 'CFO', sortOrder: 30 },
      ],
      transitions: [
        {
          ...V2_FLOW.transitions[0],
          toStepCode: 'CFO',
          condition: { field: 'needed_by', op: 'eq', value: '2027-01-15' },
        },
        { ...V2_FLOW.transitions[0], sortOrder: 1 },
      ],
    } as Flow;
    const h = harness({
      flow,
      request: requestWith({
        formData: { purpose: 'x' },
        neededByDate: day('2027-01-15'),
        requestType: typeWith(ADVANCE_FORM),
        flowVersionId: 'flow-v2',
        flowVersion: { schemaVersion: 2 },
        currentStepCode: 'REQUEST',
      }),
    });
    await submit(h);
    expect((h.flows.moveV2.mock.calls[0] as unknown[])[4]).toBe('CFO');
  });
});

describe('submitting a type that only marks the old field required', () => {
  it('goes through without a date', async () => {
    const h = harness({});
    await submit(h);
    const { data } = h.tx.request.update.mock.calls[0][0];
    expect(data.status).toBe('submitted');
    expect(data).not.toHaveProperty('neededByDate');
  });

  it('still asks for its other required fields', async () => {
    const h = harness({ request: requestWith({ formData: {} }) });
    expect(await refused(submit(h))).toMatchObject({
      code: 'REQ_FIELD_MISSING',
      details: [{ field: 'subject', reason: 'เรื่อง' }],
    });
  });

  it('an old request sent back resubmits on what its form holds', async () => {
    at('2026-12-29T09:00:00');
    const formData = { subject: 'x', needed_by_date: '2026-10-08' };
    const h = harness({
      request: requestWith({
        status: 'returned',
        requestNo: 'REQ-OLD',
        neededByDate: day('2026-10-08'),
        formData,
      }),
    });
    await submit(h);
    const { data } = h.tx.request.update.mock.calls[0][0];
    // The same writes as before the column: no date, no form, no new rules.
    expect(Object.keys(data).sort()).toEqual([
      'requestNo',
      'status',
      'submittedAt',
      'typeSnapshot',
      'updatedBy',
    ]);
    expect(h.sla.start).not.toHaveBeenCalled();
  });
});

describe('editing วันที่ต้องการ', () => {
  const returned = (overrides: Record<string, unknown> = {}) =>
    requestWith({
      status: 'returned',
      requestNo: 'REQ-1',
      neededByDate: day('2027-01-15'),
      ...overrides,
    });
  const saved = (h: ReturnType<typeof harness>) =>
    h.requests.update.mock.calls[0][0].data;

  it('on a returned request saves the new day and records it', async () => {
    const h = harness({ request: returned() });
    await h.service.update('req-1', { needed_by_date: '2027-01-20' }, actor);
    expect(saved(h).neededByDate).toEqual(day('2027-01-20'));
    expect(saved(h)).not.toHaveProperty('formData');
    expect(h.edits()).toEqual([
      expect.objectContaining({
        data: {
          side: 'requester',
          status: 'returned',
          fields: [
            {
              field: 'needed_by_date',
              title: 'วันที่ต้องการ',
              before: '2027-01-15',
              after: '2027-01-20',
            },
          ],
        },
      }),
    ]);
  });

  it('null clears it', async () => {
    const h = harness({
      request: returned({
        formData: { subject: 'x', needed_by_date: '2027-01-15' },
      }),
    });
    await h.service.update('req-1', { needed_by_date: null }, actor);
    expect(saved(h)).toMatchObject({
      neededByDate: null,
      formData: { subject: 'x' },
    });
    expect(saved(h).formData).not.toHaveProperty('needed_by_date');
  });

  it('an edit of something else rewrites neither the date nor its old name', async () => {
    const h = harness({
      request: returned({
        formData: { subject: 'x', needed_by_date: '2027-01-15' },
      }),
    });
    await h.service.update('req-1', { form_data: { subject: 'y' } }, actor);
    expect(saved(h)).not.toHaveProperty('neededByDate');
    expect(saved(h).formData).toEqual({
      subject: 'y',
      needed_by_date: '2027-01-15',
    });
  });

  it.each(['submitted', 'in_progress', 'on_hold'])(
    'is locked on a %s request, by its name and by the old ones',
    async (status) => {
      for (const dto of [
        { needed_by_date: '2027-01-20' },
        { needed_by_date: null },
        { form_data: { needed_by_date: '2027-01-20' } },
        { form_data: { needed_by: '2027-01-20' } },
      ]) {
        const h = harness({ request: returned({ status }) });
        expect(
          await refused(h.service.update('req-1', dto, actor)),
        ).toMatchObject({
          code: 'VALIDATION_FAILED',
          httpStatus: 400,
          details: [{ field: 'needed_by_date', reason: 'locked_after_submit' }],
        });
        expect(h.requests.update).not.toHaveBeenCalled();
      }
    },
  );

  it('a live edit may send the old name along unchanged', async () => {
    const h = harness({
      request: returned({
        status: 'in_progress',
        formData: { subject: 'x', needed_by_date: '2027-01-15' },
      }),
    });
    await h.service.update(
      'req-1',
      { form_data: { subject: 'y', needed_by_date: '2027-01-15' } },
      actor,
    );
    expect(
      (h.edits()[0].data as { fields: { field: string }[] }).fields.map(
        (change) => change.field,
      ),
    ).toEqual(['subject']);
  });

  it('a first draft is saved without a history line', async () => {
    const h = harness({ request: requestWith() });
    await h.service.update('req-1', { needed_by_date: '2027-01-20' }, actor);
    expect(saved(h).neededByDate).toEqual(day('2027-01-20'));
    expect(h.edits()).toEqual([]);
  });

  it('v2: saving the first step’s form moves the old name to the column and records it once sent', async () => {
    const h = harness({
      request: requestWith({
        requestNo: 'REQ-1',
        formData: { purpose: 'x', needed_by: '2027-01-15' },
        flowVersionId: 'flow-v2',
        flowVersion: { schemaVersion: 2 },
        currentStepCode: 'REQUEST',
      }),
    });
    await h.service.saveStepForm(
      'req-1',
      { data: { needed_by: '2027-01-20' } },
      actor,
    );
    expect(h.tx.request.update.mock.calls[0][0].data).toEqual({
      formData: { purpose: 'x' },
      neededByDate: day('2027-01-20'),
      updatedBy: REQUESTER,
    });
    expect(h.edits()).toHaveLength(1);
  });
});

describe('RequestRepository: what a submit asks about the date', () => {
  it('reads the company’s workday end, 17:30 when it set no calendar', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({ workdayEndMinute: 1080 })
      .mockResolvedValueOnce(null);
    const rows = new RequestRepository({
      holidayCalendar: { findUnique },
    } as never);
    expect(await rows.workdayEndMinuteOf(OSD)).toBe(1080);
    expect(await rows.workdayEndMinuteOf(OSD)).toBe(1050);
  });

  it('returns the edits since the last submit, oldest first', async () => {
    const event = (type: string, data: unknown) => ({ type, data });
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([
        event('request.edited', 3),
        event('request.edited', 2),
        event('request.submitted', {}),
        event('request.edited', 1),
      ])
      // imported: it never had a submit here
      .mockResolvedValueOnce([
        event('request.edited', 2),
        event('request.edited', 1),
      ]);
    const rows = new RequestRepository({
      requestEvent: { findMany },
    } as never);
    expect(await rows.editsSinceSubmit('req-1')).toEqual([2, 3]);
    expect(await rows.editsSinceSubmit('req-1')).toEqual([1, 2]);
  });
});
