import { Prisma } from '@prisma/client';
import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';

const REQUESTER = 'user-requester';
const RECEIVER = 'user-receiver';
const WORKER = 'user-worker';
const LOADED_AT = '2026-12-14T09:00:00.000Z';

const schema = {
  properties: {
    note: { type: 'string', title: 'หมายเหตุ' },
    budget: { type: 'number', title: 'งบประมาณ' },
    payee: { type: 'string', title: 'ผู้รับเงิน' },
  },
};

function principal(userId: string): Principal {
  // Only the fields `update` and `acknowledgeEdits` read.
  return {
    userId,
    displayName: userId,
    username: userId,
    activeCompanyId: 'company-osd',
  } as unknown as Principal;
}

function serviceWith(status: string, updateError?: unknown) {
  const update = jest.fn((args: { data: Record<string, unknown> }) =>
    updateError
      ? Promise.reject(updateError)
      : Promise.resolve({ ...found, ...args.data }),
  );
  const createEvent = jest.fn((args: unknown) => Promise.resolve(args));
  const record = jest.fn(() => Promise.resolve());
  const requestEdited = jest.fn(() => Promise.resolve());
  const tx = {
    storedFile: { findMany: jest.fn(() => Promise.resolve([])) },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    requestEvent: {
      findFirst: jest.fn(() => Promise.resolve(null)),
      create: createEvent,
    },
  };
  const found = {
    id: 'req-1',
    status,
    companyId: 'company-osd',
    typeCode: 'FI05',
    requestNo: 'REQ-OSD-2612-0001',
    requesterId: REQUESTER,
    receiverUserId: RECEIVER,
    assigneeUserId: WORKER,
    receiverOrgUnitId: null,
    severity: null,
    refType: null,
    refId: null,
    flowVersionId: null,
    flowVersion: null,
    formData: { note: 'เดิม', budget: 100, payee: 'ร้าน ก' },
    requestType: { name: 'ขอเบิก', formSchema: schema },
  };

  const removeFile = jest.fn(() => Promise.resolve({ id: 'file-1' }));
  const attachments = {
    findOfRequest: (_requestId: string, fileId: string) =>
      Promise.resolve(
        {
          'file-mine': {
            id: 'file-mine',
            fileName: 'ใบเสนอราคา.pdf',
            docCode: null,
            uploadedById: REQUESTER,
          },
          'file-team': {
            id: 'file-team',
            fileName: 'ผลงาน.pdf',
            docCode: null,
            uploadedById: WORKER,
          },
        }[fileId] ?? null,
      ),
    update: removeFile,
  };

  const service = new RequestsService(
    { update } as never,
    attachments as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { conditionFieldsFor: () => Promise.resolve(['budget']) } as never,
    {} as never,
    { requestEdited } as never,
    {} as never,
    { record } as never,
    {
      execute: (work: (prisma: typeof tx) => Promise<unknown>) => work(tx),
    } as never,
    {} as never,
    { readFields: () => Promise.resolve(['payee']) } as never,
  );
  // Visibility is `require`'s rule and has its own specs; here it only supplies the row.
  jest
    .spyOn(service as unknown as { require: () => Promise<unknown> }, 'require')
    .mockResolvedValue(found);

  return { service, update, createEvent, record, requestEdited, removeFile };
}

describe('the requester edits a request already sent (14 ธ.ค. 2569)', () => {
  it.each(['submitted', 'in_progress', 'on_hold'])(
    'saves a changed answer on a %s request, records it and tells the team',
    async (status) => {
      const { service, update, createEvent, record, requestEdited } =
        serviceWith(status);

      await service.update(
        'req-1',
        {
          form_data: { note: 'ใหม่', budget: 100, payee: 'ร้าน ก' },
          expected_updated_at: LOADED_AT,
        },
        principal(REQUESTER),
      );

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'req-1', updatedAt: new Date(LOADED_AT) },
        }),
        expect.anything(),
      );
      const edited = {
        side: 'requester',
        status,
        fields: [
          { field: 'note', title: 'หมายเหตุ', before: 'เดิม', after: 'ใหม่' },
        ],
      };
      expect(createEvent).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'request.edited', data: edited }),
      });
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'request.edited', after: edited }),
        expect.anything(),
      );
      expect(requestEdited).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'req-1' }),
        [RECEIVER, WORKER],
        { userId: REQUESTER, displayName: REQUESTER },
        'หมายเหตุ',
      );
    },
  );

  it.each([
    ['budget', 200, 'approval_condition'],
    ['payee', 'ร้าน ข', 'bound'],
  ])(
    'refuses a change to %s, which stays as submitted',
    async (field, value, reason) => {
      const { service, update } = serviceWith('in_progress');

      await expect(
        service.update(
          'req-1',
          {
            form_data: {
              note: 'เดิม',
              budget: 100,
              payee: 'ร้าน ก',
              [field]: value,
            },
          },
          principal(REQUESTER),
        ),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        details: [{ field, reason }],
      });
      expect(update).not.toHaveBeenCalled();
    },
  );

  it.each(['draft', 'returned', 'in_progress'])(
    'keeps an answer the caller did not send on a %s request, such as a field masked from them',
    async (status) => {
      const { service, update } = serviceWith(status);

      await service.update(
        'req-1',
        { form_data: { note: 'ใหม่' } },
        principal(REQUESTER),
      );

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            formData: { note: 'ใหม่', budget: 100, payee: 'ร้าน ก' },
          }),
        }),
        expect.anything(),
      );
    },
  );

  it('refuses changing who receives the request once it is sent', async () => {
    const { service, update } = serviceWith('submitted');

    await expect(
      service.update(
        'req-1',
        { receiver_user_id: WORKER },
        principal(REQUESTER),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(update).not.toHaveBeenCalled();
  });

  // `pending_approval` has its own spec: pending-approval-edit.spec.ts.
  it.each(['completed', 'approved', 'closed', 'cancelled'])(
    'refuses any edit on a %s request',
    async (status) => {
      const { service } = serviceWith(status);

      await expect(
        service.update(
          'req-1',
          { form_data: { note: 'ใหม่' } },
          principal(REQUESTER),
        ),
      ).rejects.toMatchObject({ code: 'REQ_STATE_INVALID' });
    },
  );

  it('refuses someone who is not the requester', async () => {
    const { service } = serviceWith('in_progress');

    await expect(
      service.update(
        'req-1',
        { form_data: { note: 'ใหม่' } },
        principal(WORKER),
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('answers REQ_STALE when someone saved after the caller loaded it', async () => {
    const stale = new Prisma.PrismaClientKnownRequestError('No record', {
      code: 'P2025',
      clientVersion: '6',
    });
    const { service, requestEdited } = serviceWith('in_progress', stale);

    await expect(
      service.update(
        'req-1',
        {
          form_data: { note: 'ใหม่', budget: 100, payee: 'ร้าน ก' },
          expected_updated_at: LOADED_AT,
        },
        principal(REQUESTER),
      ),
    ).rejects.toMatchObject({ code: 'REQ_STALE' });
    expect(requestEdited).not.toHaveBeenCalled();
  });

  it('records a returned request edit without notifying anyone', async () => {
    const { service, createEvent, requestEdited } = serviceWith('returned');

    await service.update(
      'req-1',
      { form_data: { note: 'ใหม่', budget: 200, payee: 'ร้าน ก' } },
      principal(REQUESTER),
    );

    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(requestEdited).not.toHaveBeenCalled();
  });

  it('writes no timeline entry for a draft autosave', async () => {
    const { service, update, createEvent } = serviceWith('draft');

    await service.update(
      'req-1',
      { form_data: { note: 'ใหม่' } },
      principal(REQUESTER),
    );

    expect(update).toHaveBeenCalledTimes(1);
    expect(createEvent).not.toHaveBeenCalled();
  });
});

describe('acknowledging edits', () => {
  it.each([
    [WORKER, 'receiver'],
    [REQUESTER, 'requester'],
  ])('records %s as the %s side', async (userId, side) => {
    const { service, createEvent } = serviceWith('in_progress');

    await expect(
      service.acknowledgeEdits('req-1', principal(userId)),
    ).resolves.toEqual({
      acknowledged: true,
      side,
    });
    expect(createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'request.edit_acknowledged',
        data: { side },
      }),
    });
  });

  // The receiver handed the work on: seeing the edits is the holder's to say.
  it.each([RECEIVER, 'user-outsider'])('refuses %s', async (userId) => {
    const { service, createEvent } = serviceWith('in_progress');

    await expect(
      service.acknowledgeEdits('req-1', principal(userId)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(createEvent).not.toHaveBeenCalled();
  });
});

describe('the requester removes a file after submit', () => {
  it('removes their own file, records it and tells the team', async () => {
    const { service, removeFile, createEvent, requestEdited } =
      serviceWith('in_progress');

    await service.removeAttachment('req-1', 'file-mine', principal(REQUESTER));

    expect(removeFile).toHaveBeenCalledTimes(1);
    expect(createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'request.edited',
        data: {
          side: 'requester',
          status: 'in_progress',
          files_removed: ['ใบเสนอราคา.pdf'],
        },
      }),
    });
    expect(requestEdited).toHaveBeenCalledWith(
      expect.anything(),
      [RECEIVER, WORKER],
      expect.anything(),
      'ลบไฟล์ ใบเสนอราคา.pdf',
    );
  });

  it('refuses removing a file the team attached', async () => {
    const { service, removeFile } = serviceWith('in_progress');

    await expect(
      service.removeAttachment('req-1', 'file-team', principal(REQUESTER)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(removeFile).not.toHaveBeenCalled();
  });
});
