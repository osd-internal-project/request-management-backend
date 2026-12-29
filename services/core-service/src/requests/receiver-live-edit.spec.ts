import { Prisma } from '@prisma/client';
import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';

const REQUESTER = 'user-requester';
const RECEIVER = 'user-receiver';
const WORKER = 'user-worker';
const LOADED_AT = '2026-12-14T09:00:00.000Z';

const receiverSchema = {
  required: ['result'],
  properties: {
    result: { type: 'string', title: 'ผลการดำเนินการ' },
    remark: { type: 'string', title: 'หมายเหตุผู้รับ' },
  },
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

function serviceWith(
  status: string,
  options: { updateError?: unknown; schemaVersion?: number } = {},
) {
  const found = {
    id: 'req-1',
    status,
    companyId: 'company-osd',
    typeCode: 'IT01',
    requestNo: 'REQ-OSD-2612-0002',
    requesterId: REQUESTER,
    receiverUserId: RECEIVER,
    assigneeUserId: WORKER,
    requesterOrgUnitId: null,
    receiverOrgUnitId: null,
    typeSnapshot: null,
    flowVersionId: options.schemaVersion ? 'flow-1' : null,
    flowVersion: options.schemaVersion
      ? { schemaVersion: options.schemaVersion }
      : null,
    receiverFormData: { result: 'ติดตั้งแล้ว' },
    requestType: { name: 'ขอติดตั้ง', receiverFormSchema: receiverSchema },
  };
  const update = jest.fn(() =>
    options.updateError
      ? Promise.reject(options.updateError)
      : Promise.resolve(found),
  );
  const removeFile = jest.fn(() => Promise.resolve({ id: 'file' }));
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
  const files: Record<string, unknown> = {
    'file-work': {
      id: 'file-work',
      fileName: 'รูปงาน.jpg',
      docCode: null,
      uploadedById: WORKER,
    },
    'file-request': {
      id: 'file-request',
      fileName: 'ใบเสนอราคา.pdf',
      docCode: 'QUOTE',
      uploadedById: REQUESTER,
    },
  };

  const service = new RequestsService(
    { update } as never,
    {
      findOfRequest: (_requestId: string, fileId: string) =>
        Promise.resolve(files[fileId] ?? null),
      update: removeFile,
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { requestEdited } as never,
    {} as never,
    { record } as never,
    {
      execute: (work: (prisma: typeof tx) => Promise<unknown>) => work(tx),
    } as never,
    {} as never,
  );
  // Visibility is `require`'s rule and has its own specs; here it only supplies the row.
  jest
    .spyOn(service as unknown as { require: () => Promise<unknown> }, 'require')
    .mockResolvedValue(found);
  jest.spyOn(service, 'findOne').mockResolvedValue(found as never);

  return { service, update, removeFile, createEvent, record, requestEdited };
}

describe('the receiver saves its form without finishing (14 ธ.ค. 2569)', () => {
  it('refuses the receiver who handed the work on (23 ธ.ค. 2569)', async () => {
    const { service, update } = serviceWith('in_progress');

    await expect(
      service.saveReceiverForm(
        'req-1',
        { data: { result: 'แก้ทีหลัง' } } as never,
        principal(RECEIVER),
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['in_progress', 'on_hold'])(
    'keeps a %s save as a draft: saved and audited, no timeline entry, nobody told',
    async (status) => {
      const { service, update, record, createEvent, requestEdited } =
        serviceWith(status);

      await service.saveReceiverForm(
        'req-1',
        { data: { remark: 'รออะไหล่' }, expected_updated_at: LOADED_AT },
        principal(WORKER),
      );

      expect(update).toHaveBeenCalledWith(
        {
          where: { id: 'req-1', updatedAt: new Date(LOADED_AT) },
          data: {
            receiverFormData: { result: 'ติดตั้งแล้ว', remark: 'รออะไหล่' },
            updatedBy: WORKER,
          },
        },
        expect.anything(),
      );
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'request.receiver_form.saved',
          after: { fields: ['remark'] },
        }),
        expect.anything(),
      );
      expect(createEvent).not.toHaveBeenCalled();
      expect(requestEdited).not.toHaveBeenCalled();
    },
  );

  it('records a correction after completed and tells the requester', async () => {
    const { service, createEvent, requestEdited } = serviceWith('completed');

    await service.saveReceiverForm(
      'req-1',
      { data: { result: 'ติดตั้งและทดสอบแล้ว' } },
      principal(WORKER),
    );

    expect(createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'request.edited',
        data: {
          side: 'receiver',
          status: 'completed',
          fields: [
            {
              field: 'result',
              title: 'ผลการดำเนินการ',
              before: 'ติดตั้งแล้ว',
              after: 'ติดตั้งและทดสอบแล้ว',
            },
          ],
        },
      }),
    });
    expect(requestEdited).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'req-1' }),
      [REQUESTER],
      { userId: WORKER, displayName: WORKER },
      'ผลการดำเนินการ',
    );
  });

  it('refuses emptying a required answer once completed', async () => {
    const { service, update } = serviceWith('completed');

    await expect(
      service.saveReceiverForm(
        'req-1',
        { data: { result: '' } },
        principal(WORKER),
      ),
    ).rejects.toMatchObject({ code: 'REQ_FIELD_MISSING' });
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses the requester, who does not carry the work', async () => {
    const { service } = serviceWith('in_progress');

    await expect(
      service.saveReceiverForm(
        'req-1',
        { data: { remark: 'x' } },
        principal(REQUESTER),
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  // `pending_approval` has its own spec: pending-approval-edit.spec.ts.
  it.each(['submitted', 'approved', 'closed', 'cancelled'])(
    'refuses a %s request',
    async (status) => {
      const { service } = serviceWith(status);

      await expect(
        service.saveReceiverForm(
          'req-1',
          { data: { remark: 'x' } },
          principal(WORKER),
        ),
      ).rejects.toMatchObject({ code: 'REQ_STATE_INVALID' });
    },
  );

  it('refuses a flow v2 request, whose steps own their forms', async () => {
    const { service } = serviceWith('in_progress', { schemaVersion: 2 });

    await expect(
      service.saveReceiverForm(
        'req-1',
        { data: { remark: 'x' } },
        principal(WORKER),
      ),
    ).rejects.toMatchObject({ code: 'REQ_STEP_INVALID' });
  });

  it('answers REQ_STALE when someone saved after the caller loaded it', async () => {
    const stale = new Prisma.PrismaClientKnownRequestError('No record', {
      code: 'P2025',
      clientVersion: '6',
    });
    const { service } = serviceWith('in_progress', { updateError: stale });

    await expect(
      service.saveReceiverForm(
        'req-1',
        { data: { remark: 'x' }, expected_updated_at: LOADED_AT },
        principal(WORKER),
      ),
    ).rejects.toMatchObject({ code: 'REQ_STALE' });
  });
});

describe('work files', () => {
  it('removes a work file its uploader attached, without telling anyone while working', async () => {
    const { service, removeFile, createEvent, requestEdited } =
      serviceWith('in_progress');

    await service.removeWorkAttachment('req-1', 'file-work', principal(WORKER));

    expect(removeFile).toHaveBeenCalledTimes(1);
    expect(createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        data: {
          side: 'receiver',
          status: 'in_progress',
          files_removed: ['รูปงาน.jpg'],
        },
      }),
    });
    expect(requestEdited).not.toHaveBeenCalled();
  });

  it('tells the requester when a work file goes after completed', async () => {
    const { service, requestEdited } = serviceWith('completed');

    await service.removeWorkAttachment('req-1', 'file-work', principal(WORKER));

    expect(requestEdited).toHaveBeenCalledWith(
      expect.anything(),
      [REQUESTER],
      expect.anything(),
      'ลบไฟล์ รูปงาน.jpg',
    );
  });

  it("refuses removing the requester's document", async () => {
    const { service, removeFile } = serviceWith('in_progress');

    await expect(
      service.removeWorkAttachment('req-1', 'file-request', principal(WORKER)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(removeFile).not.toHaveBeenCalled();
  });

  it('refuses the requester', async () => {
    const { service } = serviceWith('in_progress');

    await expect(
      service.removeWorkAttachment('req-1', 'file-work', principal(REQUESTER)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
