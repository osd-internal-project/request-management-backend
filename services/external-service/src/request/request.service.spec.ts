import { AppError } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { RequestApiService } from './request.service';

const OSD = 'company-osd';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    userId: 'user-somchai',
    username: 'somchai',
    activeCompanyId: OSD,
    orgUnitId: 'ou-sales',
    permissions: ['request.create', 'request.read'],
    isServiceAccount: false,
    pendingOrgAssignment: false,
    systemPermissions: [],
    ...overrides,
    // Only the fields these paths read. Double cast because a partial principal
    // no longer overlaps the full one enough for a single one.
  } as unknown as Principal;
}

function build() {
  const requests = {
    list: jest.fn(),
    scopedWhere: jest.fn((_actor: unknown, query: unknown) => ({
      marker: query,
    })),
    findOne: jest.fn(),
    // Requests without a step flow report no moves.
    flowMovesOf: jest.fn().mockResolvedValue(null),
  };
  const approvals = {
    coveringFor: jest.fn().mockResolvedValue([]),
    decide: jest.fn().mockResolvedValue({}),
  };
  const requestRows = {
    countByStatus: jest.fn(),
    countWhere: jest.fn(),
    findIdByNumber: jest.fn(),
  };
  const orgUnits = { descendantIdsOf: jest.fn() };
  const members = { findInUnits: jest.fn() };
  const directory = {
    searchUsers: jest.fn<
      Promise<unknown>,
      [unknown, { orgUnitIds?: readonly string[]; q?: string }]
    >(),
  };

  return {
    requests,
    approvals,
    requestRows,
    orgUnits,
    directory,
    service: new RequestApiService(
      requests as never,
      approvals as never,
      requestRows as never,
      orgUnits as never,
      members as never,
      directory as never,
    ),
  };
}

describe('a decision on a request edited while it waited (29 ธ.ค. 2569)', () => {
  const decide = (snapshotVersion: number, approval_step_id?: string) => {
    const { requests, approvals, service } = build();
    requests.findOne.mockResolvedValue({
      id: 'req-1',
      status: 'pending_approval',
      approvalCases: [{ id: 'case-1', snapshotVersion }],
    });
    const sent = service.perform(
      '11111111-1111-4111-8111-111111111111',
      'approve',
      { note: 'ok', approval_step_id },
      principal({ permissions: ['approval.decide'] }),
      'Bearer token',
      ['integration.approval.decide'],
    );
    return { sent, approvals };
  };

  it('is refused when the caller cannot say which step its card was for', async () => {
    const { sent, approvals } = decide(2);
    await expect(sent).rejects.toMatchObject({
      code: 'APV_VERSION_STALE',
      details: [{ field: 'approval_step_id', reason: 'request_edited' }],
    });
    expect(approvals.decide).not.toHaveBeenCalled();
  });

  it('goes through with the step, and without one when nothing was edited', async () => {
    const named = decide(2, 'step-2');
    await named.sent;
    expect(named.approvals.decide).toHaveBeenCalledWith(
      'case-1',
      expect.objectContaining({ expected_step_id: 'step-2' }),
      expect.anything(),
    );
    const plain = decide(1);
    await plain.sent;
    expect(plain.approvals.decide).toHaveBeenCalledTimes(1);
  });
});

describe('G-02 — the summary counts what the list would show (SCOPE-02)', () => {
  it('builds its filter with the same function the list builds its page with', async () => {
    const { requests, requestRows, service } = build();

    requestRows.countByStatus.mockResolvedValue({});
    requestRows.countWhere.mockResolvedValue(0);

    await service.summary(principal(), { view: 'created', type_code: 'PS01' });

    expect(requests.scopedWhere).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ view: 'created', type_code: 'PS01' }),
      [],
    );
  });

  it('defaults to the same view the list defaults to', async () => {
    const { requests, requestRows, service } = build();

    requestRows.countByStatus.mockResolvedValue({});
    requestRows.countWhere.mockResolvedValue(0);

    await service.summary(principal(), {});

    expect(requests.scopedWhere.mock.calls[0][1]).toMatchObject({
      view: 'involved',
    });
  });

  it('leaves a company key with no person on the whole company (The twelfth)', async () => {
    const { requests, requestRows, service } = build();

    requestRows.countByStatus.mockResolvedValue({});
    requestRows.countWhere.mockResolvedValue(0);
    requests.list.mockResolvedValue({ data: [], total: 0 });
    const machine = principal({ isServiceAccount: true });

    await service.summary(machine, {});
    await service.list(machine, { page: 1, page_size: 20 });

    expect(requests.scopedWhere.mock.calls[0][1]).toMatchObject({
      view: undefined,
    });
    expect(requests.list.mock.calls[0][1]).toMatchObject({ view: undefined });
  });

  it('still honours a view a company key asks for', async () => {
    const { requests, service } = build();

    requests.list.mockResolvedValue({ data: [], total: 0 });

    await service.list(principal({ isServiceAccount: true }), {
      page: 1,
      page_size: 20,
      view: 'created',
    });

    expect(requests.list.mock.calls[0][1]).toMatchObject({ view: 'created' });
  });

  it('keeps a person on their own involvement in the list too', async () => {
    const { requests, service } = build();

    requests.list.mockResolvedValue({ data: [], total: 0 });

    await service.list(principal(), { page: 1, page_size: 20 });

    expect(requests.list.mock.calls[0][1]).toMatchObject({ view: 'involved' });
  });

  /*
    The reason `open_total` exists at all. "งานค้างกี่ใบ" is not "how many rows
    are there" — a closed request is still counted in the breakdown, because a
    caller asking for one wants the whole picture, but rolling it into the
    outstanding figure would overstate somebody's workload every time.
  */
  it('excludes terminal statuses from the outstanding figure', async () => {
    const { requestRows, service } = build();

    requestRows.countByStatus.mockResolvedValue({
      submitted: 2,
      in_progress: 3,
      pending_approval: 2,
      closed: 12,
      cancelled: 5,
      rejected: 1,
    });
    requestRows.countWhere.mockResolvedValue(1);

    const summary = await service.summary(principal(), {});

    expect(summary.open_total).toBe(7);
    expect(summary.total).toBe(25);
    expect(summary.overdue).toBe(1);
    expect(summary.counts.closed).toBe(12);
  });

  it('counts overdue with the overdue filter switched on, not from the breakdown', async () => {
    const { requests, requestRows, service } = build();

    requestRows.countByStatus.mockResolvedValue({});
    requestRows.countWhere.mockResolvedValue(4);

    await service.summary(principal(), { view: 'involved' });

    expect(requests.scopedWhere).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ overdue: true }),
      [],
    );
  });
});

describe('G-09 — create_child is a fact, not an action', () => {
  const REF = 'f7f7609e-9317-454e-875d-ec543bc4caf0';

  const requestAt = (status: string) => ({
    id: 'req-1',
    requestNo: 'REQ-OSD-PS01-26090003',
    status,
    requesterId: 'user-somchai',
    receiverUserId: null,
    assigneeUserId: null,
    requesterOrgUnitId: 'ou-sales',
    receiverOrgUnitId: null,
    approvalCases: [],
  });

  it('never offers it as something to send', async () => {
    const { requests, service } = build();

    requests.findOne.mockResolvedValue(requestAt('in_progress'));

    const answer = await service.actionsFor(REF, principal());

    expect(answer.actions.map((a) => a.action)).not.toContain('create_child');
  });

  it('reports it separately so a caller still knows a child is allowed', async () => {
    const { requests, service } = build();

    requests.findOne.mockResolvedValue(requestAt('in_progress'));

    expect((await service.actionsFor(REF, principal())).can_create_child).toBe(
      true,
    );
  });

  it('says yes under a closed request, no under a cancelled one', async () => {
    const { requests, service } = build();
    const allowed = async (status: string) => {
      requests.findOne.mockResolvedValue(requestAt(status));
      return (await service.actionsFor(REF, principal())).can_create_child;
    };

    expect(await allowed('closed')).toBe(true);
    expect(await allowed('cancelled')).toBe(false);
    expect(await allowed('rejected')).toBe(false);
  });

  it('strips it from every row of a list too', async () => {
    const { requests, service } = build();

    requests.list.mockResolvedValue({
      data: [{ id: 'r1', available_actions: ['comment', 'create_child'] }],
      total: 1,
      page: 1,
      page_size: 20,
    });

    const page = (await service.list(principal(), {} as never)) as {
      data: { available_actions: string[] }[];
    };

    expect(page.data[0].available_actions).toEqual(['comment']);
  });
});

describe('G-03 — looking somebody up', () => {
  it('asks the shared directory, so the answer matches GET /users', async () => {
    const { directory, service } = build();

    directory.searchUsers.mockResolvedValue({ data: [], total: 0 });

    await service.searchUsers(principal(), { q: 'ชนะกุล' } as never);

    expect(directory.searchUsers).toHaveBeenCalledWith(
      expect.objectContaining({ activeCompanyId: OSD }),
      expect.objectContaining({ q: 'ชนะกุล' }),
    );
  });

  it('resolves the caller own subtree for scope=team', async () => {
    const { orgUnits, directory, service } = build();

    orgUnits.descendantIdsOf.mockResolvedValue(['ou-sales', 'ou-getter']);
    directory.searchUsers.mockResolvedValue({ data: [], total: 0 });

    await service.searchUsers(principal(), { scope: 'team' } as never);

    expect(orgUnits.descendantIdsOf).toHaveBeenCalledWith('ou-sales');
    expect(directory.searchUsers.mock.calls[0][1].orgUnitIds).toEqual([
      'ou-sales',
      'ou-getter',
    ]);
  });

  /*
    Somebody in the รอจัดสังกัด queue asking for "my team" has no team. The
    empty list has to reach the directory, where it means "nobody" — dropping
    it would answer the narrowest possible question with the whole company.
  */
  it('asks for nobody, not everybody, when the caller has no group', async () => {
    const { orgUnits, directory, service } = build();

    directory.searchUsers.mockResolvedValue({ data: [], total: 0 });

    await service.searchUsers(
      principal({ orgUnitId: null, pendingOrgAssignment: true }),
      { scope: 'team' } as never,
    );

    expect(orgUnits.descendantIdsOf).not.toHaveBeenCalled();
    expect(directory.searchUsers.mock.calls[0][1].orgUnitIds).toEqual([]);
  });

  it('does not narrow by group at all for the default company scope', async () => {
    const { directory, service } = build();

    directory.searchUsers.mockResolvedValue({ data: [], total: 0 });

    await service.searchUsers(principal(), {} as never);

    expect(directory.searchUsers.mock.calls[0][1].orgUnitIds).toBeUndefined();
  });
});

/**
 * The dispatcher's own gate. Every other route on this port states its acting
 * permission in a decorator and `ActingPolicyGuard` enforces it; this one
 * route performs fourteen verbs with a different permission each, so the
 * check moved inside. These tests are why it is not merely documentation.
 */
describe('the action dispatcher checks the acting user per verb', () => {
  it('refuses a verb the person lacks the permission for', async () => {
    const { requests, requestRows, service } = build();

    // `hold` needs `request.hold`; this person holds only create and read.
    const refused = await service
      .perform(
        'REQ-OSD-PS01-26090001',
        'hold',
        { reason: 'รอของ' },
        principal(),
        'Bearer token',
        undefined,
      )
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(AppError);
    const error = refused as AppError;

    expect(error.code).toBe('FORBIDDEN');
    /*
      Names the missing permission, so an integrator holding a perfectly good
      key reads which grant the *person* lacks rather than assuming the key is
      wrong and rotating it.
    */
    expect(error.details).toContainEqual({
      field: 'permission',
      reason: 'request.hold',
    });

    // Refused before the reference is even resolved, so a caller without the
    // permission cannot use the endpoint to find out what exists.
    expect(requestRows.findIdByNumber).not.toHaveBeenCalled();
    expect(requests.findOne).not.toHaveBeenCalled();
  });

  it('admits the same verb once the person holds it', async () => {
    const { service, requests } = build();
    const hold = jest.fn<Promise<{ id: string }>, []>();
    hold.mockResolvedValue({ id: 'req-1' });
    (requests as unknown as { hold: typeof hold }).hold = hold;

    await service.perform(
      '11111111-2222-3333-4444-555555555555',
      'hold',
      { reason: 'รอของ', follow_up_date: '2099-01-15' },
      principal({ permissions: ['request.hold'] }),
      'Bearer token',
      undefined,
    );

    expect(hold).toHaveBeenCalled();
  });

  it('passes the follow-up day of a hold on, and refuses a hold without one', async () => {
    const { service, requests } = build();
    const hold = jest.fn(() => Promise.resolve({ id: 'req-1' }));
    (requests as unknown as { hold: typeof hold }).hold = hold;
    const send = (body: Record<string, string>) =>
      service.perform(
        '11111111-2222-3333-4444-555555555555',
        'hold',
        body,
        principal({ permissions: ['request.hold'] }),
        'Bearer token',
        undefined,
      );

    await expect(send({ reason: 'รอของ' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ field: 'follow_up_date', reason: 'required' }],
    });
    expect(hold).not.toHaveBeenCalled();

    await send({ reason: 'รอของ', follow_up_date: '2099-01-15' });
    expect(hold).toHaveBeenCalledWith(
      '11111111-2222-3333-4444-555555555555',
      { reason: 'รอของ', follow_up_date: '2099-01-15' },
      expect.anything(),
    );
  });

  it('declines work handed to the person, with the reason', async () => {
    const { service, requests } = build();
    const decline = jest.fn(() => Promise.resolve({ id: 'req-1' }));
    (requests as unknown as { decline: typeof decline }).decline = decline;
    const send = (body: Record<string, string>, permissions: string[]) =>
      service.perform(
        '11111111-2222-3333-4444-555555555555',
        'decline',
        body,
        principal({ permissions: permissions as never }),
        'Bearer token',
        undefined,
      );

    await expect(send({ reason: 'ลา' }, [])).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(send({}, ['request.work'])).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await send({ reason: 'ลา' }, ['request.work']);
    expect(decline).toHaveBeenCalledTimes(1);
  });

  it('refuses a verb the key has no scope for, even when the person may', async () => {
    const { service, requests } = build();
    const hold = jest.fn();
    (requests as unknown as { hold: typeof hold }).hold = hold;

    await expect(
      service.perform(
        '11111111-2222-3333-4444-555555555555',
        'hold',
        { reason: 'รอของ' },
        principal({ permissions: ['request.hold'] }),
        'Bearer token',
        ['integration.request.create', 'integration.request.read'],
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(hold).not.toHaveBeenCalled();
  });

  it('admits the verb when both the key and the person hold it', async () => {
    const { service, requests } = build();
    const hold = jest.fn<Promise<{ id: string }>, []>();
    hold.mockResolvedValue({ id: 'req-1' });
    (requests as unknown as { hold: typeof hold }).hold = hold;

    await service.perform(
      '11111111-2222-3333-4444-555555555555',
      'hold',
      { reason: 'รอของ', follow_up_date: '2099-01-15' },
      principal({ permissions: ['request.hold'] }),
      'Bearer token',
      ['integration.request.hold'],
    );

    expect(hold).toHaveBeenCalled();
  });

  it('still rejects an unknown verb as a validation error, not a 403', async () => {
    const { service } = build();

    await expect(
      service.perform(
        'ref',
        'teleport',
        {},
        principal(),
        'Bearer token',
        undefined,
      ),
    ).rejects.toEqual(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });
});

describe('step flow — advance through the external API', () => {
  const REF = '11111111-2222-3333-4444-555555555555';

  it('hands to_step to the same service method the screen calls', async () => {
    const { service, requests } = build();
    const advance = jest.fn<Promise<{ id: string }>, unknown[]>();
    advance.mockResolvedValue({ id: 'req-1' });
    (requests as unknown as { advance: typeof advance }).advance = advance;

    await service.perform(
      REF,
      'advance',
      { to_step: 'INSTALL' },
      principal({ permissions: ['request.work'] }),
      'Bearer token',
      undefined,
    );

    expect(advance).toHaveBeenCalledWith(
      REF,
      { to_step: 'INSTALL' },
      expect.anything(),
      'Bearer token',
    );
  });

  it('refuses advance without to_step', async () => {
    const { service } = build();

    await expect(
      service.perform(
        REF,
        'advance',
        {},
        principal({ permissions: ['request.work'] }),
        'Bearer token',
        undefined,
      ),
    ).rejects.toEqual(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });

  it('refuses a person without request.work', async () => {
    const { service } = build();

    await expect(
      service.perform(
        REF,
        'advance',
        { to_step: 'INSTALL' },
        principal(),
        'Bearer token',
        undefined,
      ),
    ).rejects.toEqual(expect.objectContaining({ code: 'FORBIDDEN' }));
  });
});

describe('the comment list a chat can draw as a table', () => {
  const REF = 'f7f7609e-9317-454e-875d-ec543bc4caf0';

  const withComments = {
    id: REF,
    comments: [
      {
        body: 'รับเรื่องแล้ว',
        createdAt: new Date('2026-10-28T02:00:00Z'),
        author: { displayName: 'สมชาย' },
      },
      {
        body: 'ส่งงานแล้ว',
        createdAt: new Date('2026-10-28T05:00:00Z'),
        author: { displayName: 'สมหญิง' },
      },
    ],
  };

  it('puts the newest first, with the author as a plain name', async () => {
    const { requests, service } = build();

    requests.findOne.mockResolvedValue(withComments);

    expect(await service.commentsOf(REF, principal())).toEqual({
      data: [
        {
          author: 'สมหญิง',
          body: 'ส่งงานแล้ว',
          createdAt: new Date('2026-10-28T05:00:00Z'),
        },
        {
          author: 'สมชาย',
          body: 'รับเรื่องแล้ว',
          createdAt: new Date('2026-10-28T02:00:00Z'),
        },
      ],
      total: 2,
    });
  });

  it('answers an empty list for a request nobody has commented on', async () => {
    const { requests, service } = build();

    requests.findOne.mockResolvedValue({ id: REF, comments: [] });

    expect(await service.commentsOf(REF, principal())).toEqual({
      data: [],
      total: 0,
    });
  });

  it('reads through the same visibility check, so a hidden request is 404 (SCOPE-03)', async () => {
    const { requests, service } = build();

    requests.findOne.mockRejectedValue(
      new AppError('NOT_FOUND', 'ไม่พบคำขอที่ระบุ'),
    );

    await expect(service.commentsOf(REF, principal())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('turns a number from another company into 404 before reading anything', async () => {
    const { requestRows, requests, service } = build();

    requestRows.findIdByNumber.mockResolvedValue(null);

    await expect(
      service.commentsOf('REQ-OTHER-01-26100001', principal()),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(requests.findOne).not.toHaveBeenCalled();
  });
});

/**
 * `update` also edits a request already sent (14 ธ.ค. 2569), so `submit` with a
 * corrected form must not change the form of a request it is about to refuse.
 */
describe('submit with form_data', () => {
  const ID = '11111111-2222-3333-4444-555555555555';

  it.each([
    ['returned', 1],
    ['draft', 1],
    ['in_progress', 0],
  ])(
    'on a %s request applies the form %i time(s) before submitting',
    async (status, times) => {
      const { service, requests } = build();
      const update = jest.fn().mockResolvedValue({});
      const submit = jest.fn().mockResolvedValue({});
      Object.assign(requests, { update, submit });
      requests.findOne.mockResolvedValue({ id: ID, status });

      await service.perform(
        ID,
        'resubmit',
        { form_data: { note: 'แก้แล้ว' } },
        principal(),
        'Bearer token',
        undefined,
      );

      expect(update).toHaveBeenCalledTimes(times);
      expect(submit).toHaveBeenCalledTimes(1);
    },
  );
});

describe('วันที่ต้องการ (28 ธ.ค. 2569)', () => {
  const ID = '11111111-2222-3333-4444-555555555555';

  it('goes to core beside the form when a request is raised', async () => {
    const { service, requests } = build();
    const create = jest.fn().mockResolvedValue({ id: ID });
    Object.assign(requests, {
      create,
      submit: jest.fn().mockResolvedValue({}),
    });
    requests.findOne.mockResolvedValue({ id: ID, status: 'submitted' });

    await service.createAndSubmit(
      {
        type_code: 'BS-01',
        form_data: { subject: 'x' },
        needed_by_date: '2027-01-15',
        receiver_user_id: 'u-1',
      },
      principal(),
      'Bearer token',
    );

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        form_data: { subject: 'x' },
        needed_by_date: '2027-01-15',
      }),
      expect.anything(),
    );
  });

  it.each(['2027-01-20', null])(
    'a resubmit may change only the date (%p)',
    async (needed_by_date) => {
      const { service, requests } = build();
      const update = jest.fn().mockResolvedValue({});
      Object.assign(requests, {
        update,
        submit: jest.fn().mockResolvedValue({}),
      });
      requests.findOne.mockResolvedValue({ id: ID, status: 'returned' });

      await service.perform(
        ID,
        'resubmit',
        { needed_by_date },
        principal(),
        'Bearer token',
        undefined,
      );

      expect(update).toHaveBeenCalledWith(
        ID,
        { form_data: undefined, needed_by_date },
        expect.anything(),
      );
    },
  );
});

describe('change_receiver', () => {
  it('sends the person, the team and the note (23 ธ.ค. 2569)', async () => {
    const { service, requests } = build();
    const changeReceiver = jest.fn<Promise<{ id: string }>, unknown[]>();
    changeReceiver.mockResolvedValue({ id: 'req-1' });
    Object.assign(requests, { changeReceiver });
    const requester = principal({ permissions: ['request.create'] });
    const ref = '11111111-2222-3333-4444-555555555555';
    const body = {
      receiver_user_id: 'u-new',
      receiver_org_unit_id: 'ou-new',
      note: 'ส่งผิดคน',
    };

    await service.perform(
      ref,
      'change_receiver',
      body,
      requester,
      'Bearer token',
      ['integration.request.create'],
    );

    expect(changeReceiver).toHaveBeenCalledWith(ref, body, requester);
  });
});

describe('assign', () => {
  it('keeps the note, so the log says why the work moved (23 ธ.ค. 2569)', async () => {
    const { service, requests } = build();
    const assign = jest.fn<Promise<{ id: string }>, unknown[]>();
    assign.mockResolvedValue({ id: 'req-1' });
    (requests as unknown as { assign: typeof assign }).assign = assign;
    const holder = principal({ permissions: ['request.work'] });
    const ref = '11111111-2222-3333-4444-555555555555';

    await service.perform(
      ref,
      'assign',
      { assignee_user_id: 'u-member', note: 'ช่วยดูต่อ' },
      holder,
      'Bearer token',
      undefined,
    );

    expect(assign).toHaveBeenCalledWith(
      ref,
      { assignee_user_id: 'u-member', note: 'ช่วยดูต่อ' },
      holder,
    );
  });
});

describe('transfer — a head hands a team request to a member (17 ธ.ค. 2569)', () => {
  const REF = '11111111-2222-3333-4444-555555555555';

  it('dispatches with the chosen member and the note', async () => {
    const { service, requests } = build();
    const transfer = jest.fn<Promise<{ id: string }>, unknown[]>();
    transfer.mockResolvedValue({ id: 'req-1' });
    (requests as unknown as { transfer: typeof transfer }).transfer = transfer;
    const head = principal({ permissions: ['request.transfer'] });

    await service.perform(
      REF,
      'transfer',
      { assignee_user_id: 'u-member', note: 'ช่วยดูต่อ' },
      head,
      'Bearer token',
      ['integration.request.transfer'],
    );

    expect(transfer).toHaveBeenCalledWith(
      REF,
      { assignee_user_id: 'u-member', note: 'ช่วยดูต่อ' },
      head,
    );
  });

  it('needs request.transfer — request.work is not enough', async () => {
    const { service } = build();

    await expect(
      service.perform(
        REF,
        'transfer',
        { assignee_user_id: 'u-member' },
        principal({ permissions: ['request.work'] }),
        'Bearer token',
        undefined,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('asks for the member when none is sent', async () => {
    const { service, requests } = build();
    (requests as unknown as { transfer: jest.Mock }).transfer = jest.fn();

    await expect(
      service.perform(
        REF,
        'transfer',
        {},
        principal({ permissions: ['request.transfer'] }),
        'Bearer token',
        undefined,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('reopen', () => {
  const requester = principal({ permissions: ['request.create'] });
  const ref = '11111111-2222-3333-4444-555555555555';

  function withReopen() {
    const { service, requests } = build();
    const reopen = jest.fn<Promise<{ id: string }>, unknown[]>();
    reopen.mockResolvedValue({ id: 'req-1' });
    Object.assign(requests, { reopen });
    return { service, reopen };
  }

  it('sends the reason (23 ธ.ค. 2569)', async () => {
    const { service, reopen } = withReopen();
    const body = { reason: 'ยังไม่ได้ส่งไฟล์' };

    await service.perform(ref, 'reopen', body, requester, 'Bearer token', [
      'integration.request.create',
    ]);

    expect(reopen).toHaveBeenCalledWith(ref, body, requester);
  });

  it('refuses without one', async () => {
    const { service, reopen } = withReopen();

    await expect(
      service.perform(ref, 'reopen', {}, requester, 'Bearer token', [
        'integration.request.create',
      ]),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(reopen).not.toHaveBeenCalled();
  });
});
