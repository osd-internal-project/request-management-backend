import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';

const REQUESTER = 'user-requester';
const WORKER = 'user-worker';

const formSchema = {
  required: ['note'],
  properties: {
    note: { type: 'string', title: 'หมายเหตุ' },
    amount: { type: 'number', title: 'จำนวนเงิน' },
    payee: {
      type: 'string',
      title: 'ผู้รับเงิน',
      'x-bind': 'disbursement.payee',
    },
  },
};
const receiverFormSchema = {
  required: ['result'],
  properties: { result: { type: 'string', title: 'ผลการดำเนินการ' } },
};
const stepSchema = {
  required: ['qty'],
  properties: { qty: { type: 'number', title: 'จำนวนที่ผลิต' } },
};

function principal(userId: string): Principal {
  // Only the fields these paths read; no `permissions`, so no scope grant reaches.
  return {
    userId,
    displayName: userId,
    username: userId,
    activeCompanyId: 'company-osd',
  } as unknown as Principal;
}

const file = (id: string, uploadedById: string, docCode: string | null) => ({
  id,
  docCode,
  uploadedById,
  fileName: `${id}.pdf`,
  storageKey: `requests/req-1/${id}`,
  deletedAt: null,
});

function serviceWith(
  options: {
    subject?: string;
    planned?: boolean;
    restarted?: boolean;
    read?: string[];
    stepCode?: string;
  } = {},
) {
  const attachments = [
    file('quote', REQUESTER, 'QUOTE'),
    file('extra', REQUESTER, null),
    file('team', WORKER, null),
  ];
  const found = {
    id: 'req-1',
    status: 'pending_approval',
    companyId: 'company-osd',
    typeCode: 'DSC',
    requestNo: 'REQ-OSD-2612-0009',
    requesterId: REQUESTER,
    receiverUserId: WORKER,
    assigneeUserId: null,
    requesterOrgUnitId: null,
    receiverOrgUnitId: null,
    severity: null,
    refType: null,
    refId: null,
    neededByDate: null,
    handoverAt: null,
    typeSnapshot: null,
    currentStepCode: options.stepCode ?? null,
    flowVersionId: options.stepCode ? 'flow-1' : null,
    flowVersion: options.stepCode ? { schemaVersion: 1 } : null,
    formData: { note: 'เดิม', amount: 100, payee: 'ร้าน ก' },
    receiverFormData: { result: 'เสร็จแล้ว' },
    stepFormData: { QC: { qty: 10 } },
    requestType: {
      name: 'ขอเบิก',
      formSchema,
      receiverFormSchema,
      requiredDocs: [{ code: 'QUOTE', name: 'ใบเสนอราคา', required: true }],
      refRequired: false,
    },
    attachments,
  };
  const order: string[] = [];
  const did = (name: string) => () => {
    order.push(name);
    return Promise.resolve(name === 'openRound' ? { id: 'case-2' } : {});
  };
  const round = {
    id: 'case-1',
    subjectType: options.subject ?? 'request:DSC:pre',
  };
  const approvals = {
    openRoundOf: jest.fn(() => Promise.resolve(round)),
    planNewRound: jest.fn(() =>
      Promise.resolve(
        options.planned === false
          ? null
          : { round, restarted: options.restarted ?? false },
      ),
    ),
    claimRound: jest.fn(did('claimRound')),
    openRound: jest.fn(did('openRound')),
    announceRound: jest.fn(() => Promise.resolve()),
    announceEdit: jest.fn(() => Promise.resolve()),
    conditionFieldsFor: () => Promise.resolve(['amount']),
  };
  const update = jest.fn((args: { where: unknown; data: object }) => {
    order.push('update');
    return Promise.resolve({ ...found, ...args.data });
  });
  const createEvent = jest.fn((args: { data: { data: unknown } }) =>
    Promise.resolve(args),
  );
  const removeFile = jest.fn(did('removeFile'));
  const requestEdited = jest.fn(() => Promise.resolve());
  const tx = {
    request: { update },
    storedFile: { findMany: () => Promise.resolve([]) },
    $queryRaw: () => Promise.resolve([]),
    requestEvent: {
      findFirst: () => Promise.resolve(null),
      create: createEvent,
    },
  };

  const service = new RequestsService(
    { update } as never,
    {
      findOfRequest: (_requestId: string, id: string) =>
        Promise.resolve(attachments.find((one) => one.id === id) ?? null),
      update: removeFile,
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    approvals as never,
    {} as never,
    { requestEdited } as never,
    {} as never,
    { record: () => Promise.resolve() } as never,
    {
      execute: (work: (prisma: typeof tx) => Promise<unknown>) => work(tx),
    } as never,
    {
      load: () =>
        Promise.resolve({
          schemaVersion: 1,
          steps: [{ code: 'QC', formSchema: stepSchema }],
          transitions: [],
        }),
    } as never,
    {
      fieldsAlreadyRead: () => Promise.resolve(options.read ?? []),
    } as never,
  );
  // Visibility is `require`'s rule and has its own specs; here it only supplies the row.
  jest
    .spyOn(service as unknown as { require: () => Promise<unknown> }, 'require')
    .mockResolvedValue(found);
  jest.spyOn(service, 'findOne').mockResolvedValue(found as never);

  return {
    service,
    approvals,
    order,
    update,
    createEvent,
    removeFile,
    requestEdited,
  };
}

const edit = (
  service: RequestsService,
  form_data: Record<string, unknown>,
  who = REQUESTER,
) => service.update('req-1', { form_data }, principal(who));

describe('the requester edits a request waiting for approval (29 ธ.ค. 2569)', () => {
  it('saves the answer and asks the approver again, without a second submit', async () => {
    const { service, approvals, order, update, createEvent, requestEdited } =
      serviceWith();

    await edit(service, { note: 'ใหม่' });

    // The old round is closed before the form changes and the new one opens after it.
    expect(order).toEqual(['claimRound', 'update', 'openRound']);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'req-1', status: 'pending_approval' },
      }),
      expect.anything(),
    );
    expect(approvals.planNewRound).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'case-1' }),
      expect.objectContaining({ note: 'ใหม่', amount: 100 }),
      {},
    );
    expect(approvals.announceRound).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'case-2' },
      expect.anything(),
      'หมายเหตุ',
    );
    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(createEvent.mock.calls[0][0].data).toMatchObject({
      type: 'request.edited',
      data: {
        side: 'requester',
        status: 'pending_approval',
        fields: [{ field: 'note', before: 'เดิม', after: 'ใหม่' }],
      },
    });
    // The receiver has not been given this request yet.
    expect(requestEdited).not.toHaveBeenCalled();
  });

  it('puts on the timeline that an approval already given starts over', async () => {
    const { service, createEvent } = serviceWith({ restarted: true });
    await edit(service, { note: 'ใหม่' });
    expect(createEvent.mock.calls[0][0].data.data).toMatchObject({
      approval_restarted: true,
    });
  });

  it('may change a field the ladder tests, because the ladder is worked out again', async () => {
    const { service, update } = serviceWith();
    await edit(service, { amount: 9000 });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('may change a field another module reads until that module has read it', async () => {
    const free = serviceWith();
    await edit(free.service, { payee: 'ร้าน ข' });
    expect(free.update).toHaveBeenCalledTimes(1);

    const read = serviceWith({ read: ['payee'] });
    await expect(edit(read.service, { payee: 'ร้าน ข' })).rejects.toMatchObject(
      {
        details: [{ field: 'payee', reason: 'bound' }],
      },
    );
    expect(read.order).toEqual([]);
  });

  it('asks nobody again when nothing changed', async () => {
    const { service, approvals, order } = serviceWith();
    await edit(service, { note: 'เดิม' });
    expect(order).toEqual([]);
    expect(approvals.announceRound).not.toHaveBeenCalled();
  });

  it('refuses an edit that leaves a required field empty, naming the field', async () => {
    const { service, order } = serviceWith();
    await expect(edit(service, { note: '' })).rejects.toMatchObject({
      code: 'REQ_FIELD_MISSING',
      details: [{ field: 'note' }],
    });
    expect(order).toEqual([]);
  });

  it('refuses the receiver, and the requester once their work is being checked', async () => {
    const pre = serviceWith();
    await expect(
      edit(pre.service, { note: 'x' }, WORKER),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const post = serviceWith({ subject: 'request:DSC' });
    await expect(edit(post.service, { note: 'x' })).rejects.toMatchObject({
      code: 'REQ_STATE_INVALID',
    });
  });

  it('only tells the approver about a file removed before anybody approved', async () => {
    const { service, approvals, order } = serviceWith({ planned: false });

    await service.removeAttachment('req-1', 'extra', principal(REQUESTER));

    expect(approvals.planNewRound).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      { onlyIfApproved: true },
    );
    expect(order).toEqual(['claimRound', 'removeFile']);
    expect(approvals.announceEdit).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'case-1' }),
      expect.anything(),
      'ลบไฟล์ extra.pdf',
    );
  });

  it.each([
    ['a required document', 'quote', 'REQ_DOC_MISSING'],
    ['a file somebody else attached', 'team', 'FORBIDDEN'],
  ])('keeps %s', async (_case, id, code) => {
    const { service, removeFile } = serviceWith();
    await expect(
      service.removeAttachment('req-1', id, principal(REQUESTER)),
    ).rejects.toMatchObject({ code });
    expect(removeFile).not.toHaveBeenCalled();
  });
});

describe('the receiver edits work waiting for its check (29 ธ.ค. 2569)', () => {
  const post = { subject: 'request:DSC' };
  const save = (service: RequestsService, result: string) =>
    service.saveReceiverForm('req-1', { data: { result } }, principal(WORKER));

  it('saves the result and the check starts over', async () => {
    const { service, order, createEvent } = serviceWith(post);
    await save(service, 'แก้แล้ว');
    expect(order).toEqual(['claimRound', 'update', 'openRound']);
    expect(createEvent.mock.calls[0][0].data).toMatchObject({
      type: 'request.edited',
      data: { side: 'receiver', status: 'pending_approval' },
    });
  });

  it('keeps the result complete', async () => {
    const { service, order } = serviceWith(post);
    await expect(save(service, '')).rejects.toMatchObject({
      code: 'REQ_FIELD_MISSING',
    });
    expect(order).toEqual([]);
  });

  it('is refused while the approver still judges what was asked for', async () => {
    const { service } = serviceWith();
    await expect(save(service, 'x')).rejects.toMatchObject({
      code: 'REQ_STATE_INVALID',
    });
  });

  it('corrects a flow step at its own form, which must still pass', async () => {
    const step = { subject: 'request:DSC:step:QC', stepCode: 'QC' };
    const { service, order, update } = serviceWith(step);
    await expect(
      service.saveStepForm('req-1', { data: { qty: null } }, principal(WORKER)),
    ).rejects.toMatchObject({ details: [{ field: 'qty' }] });
    await expect(save(service, 'x')).rejects.toMatchObject({
      code: 'REQ_STATE_INVALID',
    });

    await service.saveStepForm(
      'req-1',
      { data: { qty: 12 } },
      principal(WORKER),
    );

    expect(order).toEqual(['claimRound', 'update', 'openRound']);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'req-1', status: 'pending_approval' },
        data: expect.objectContaining({
          stepFormData: { QC: { qty: 12 } },
        }) as unknown,
      }),
    );
  });
});
