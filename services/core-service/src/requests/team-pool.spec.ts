import { Prisma } from '@prisma/client';
import { AppError } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';
import type { RequestWithType } from './request.repository';

/**
 * 17 ธ.ค. 2569 — a request sent to a team with nobody named waits in the team's
 * queue; a member takes it, or a head transfers it. Plus A1: handing a ticket
 * on before anyone received it hands over the receiver.
 *
 * One test per row of the plan's tables (docs/plans/team-pool-transfer.md §3).
 */

const OSD = 'company-osd';
const TEAM = 'ou-it';
const REQUESTER = 'u-requester';
const MEMBER = 'u-member';
const OTHER_MEMBER = 'u-member-2';
const HEAD = 'u-head';
const STRANGER = 'u-stranger';

function principal(
  userId: string,
  opts: { member?: string[]; led?: string[] } = {},
): Principal {
  return {
    userId,
    activeCompanyId: OSD,
    username: userId,
    ledUnitIds: opts.led ?? [],
    memberUnitIds: opts.member ?? [],
    permissions: ['request.read', 'request.work', 'request.transfer'],
  } as unknown as Principal;
}

const member = principal(MEMBER, { member: [TEAM, 'ou-company'] });
const head = principal(HEAD, { led: [TEAM] });
const stranger = principal(STRANGER, { member: ['ou-sales'] });

function request(overrides: Record<string, unknown> = {}): RequestWithType {
  return {
    id: 'req-1',
    requestNo: 'OSD-IT-2612-0001',
    companyId: OSD,
    typeCode: 'IT',
    status: 'submitted',
    requesterId: REQUESTER,
    receiverUserId: null,
    assigneeUserId: null,
    requesterOrgUnitId: 'ou-sales',
    receiverOrgUnitId: TEAM,
    formData: {},
    requestType: {
      receiverUserId: null,
      receiveMode: 'POOL',
      approvalPolicy: {},
    },
    attachments: [],
    ...overrides,
  } as unknown as RequestWithType;
}

interface Setup {
  members?: string[];
  manager?: string | null;
  kind?: string | null;
  /** Where each person sits, for a move to another team. */
  units?: Record<string, string>;
  /** People whose roles cannot accept or finish work. */
  cannotWork?: string[];
  /** What the conditional update reports — 0 is somebody else got there first. */
  taken?: number;
  /** Who the requester last sent it away from. */
  sentAwayFrom?: string;
}

function serviceWith(row: RequestWithType, setup: Setup = {}) {
  const members = setup.members ?? [MEMBER, OTHER_MEMBER];
  const updateMany: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const events: { type: string; data?: unknown }[] = [];

  const prisma = {
    request: {
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        return Promise.resolve({ ...row, ...data });
      }),
      updateMany: jest.fn((args: Record<string, unknown>) => {
        updateMany.push(args);
        return Promise.resolve({ count: setup.taken ?? 1 });
      }),
      findUniqueOrThrow: jest.fn(() => Promise.resolve(row)),
    },
  };
  const sla = {
    resume: jest.fn(() => Promise.resolve()),
    pause: jest.fn(() => Promise.resolve()),
    markResponded: jest.fn(() => Promise.resolve()),
  };
  const notifications = {
    requestHandedOver: jest.fn(() => Promise.resolve()),
    requestSentAway: jest.fn(() => Promise.resolve()),
  };

  const service = new RequestsService(
    {
      findWithType: jest.fn(() => Promise.resolve(row)),
      findReceiver: jest.fn((id: string) =>
        Promise.resolve(
          id === STRANGER || members.includes(id) || id === HEAD
            ? { id }
            : null,
        ),
      ),
      isTeamMember: jest.fn((_c: string, team: string, id: string) =>
        Promise.resolve(
          team === TEAM ? members.includes(id) : setup.units?.[id] === team,
        ),
      ),
      activeManagerOf: jest.fn((_c: string, team: string) =>
        Promise.resolve(
          team !== TEAM
            ? null
            : setup.manager === undefined
              ? HEAD
              : setup.manager,
        ),
      ),
      maySeeWorkThrough: jest.fn((id: string) =>
        Promise.resolve(!(setup.cannotWork ?? []).includes(id)),
      ),
      whoMayWork: jest.fn((ids: string[]) =>
        Promise.resolve(
          ids.filter((id) => !(setup.cannotWork ?? []).includes(id)),
        ),
      ),
      unitKindOf: jest.fn(() =>
        Promise.resolve(setup.kind === undefined ? 'DEPARTMENT' : setup.kind),
      ),
      teamMemberIds: jest.fn(() => Promise.resolve(members)),
      openLoad: jest.fn(() => Promise.resolve(new Map())),
      lastSentAwayFrom: jest.fn(() =>
        Promise.resolve(setup.sentAwayFrom ?? null),
      ),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      findAssignable: jest.fn((id: string) =>
        Promise.resolve(id.startsWith('ou-') ? { id, name: id } : null),
      ),
      unitOfMember: jest.fn((id: string) =>
        Promise.resolve(setup.units?.[id] ?? null),
      ),
    } as never,
    {} as never,
    {} as never,
    sla as never,
    notifications as never,
    {} as never,
    { record: jest.fn(() => Promise.resolve()) } as never,
    {
      execute: jest.fn((work: (client: unknown) => unknown) => work(prisma)),
    } as never,
    {} as never,
  );
  jest.spyOn(service as never, 'recordEvent').mockImplementation(((
    _: unknown,
    entry: { type: string; data?: unknown },
  ) => {
    events.push(entry);
    return Promise.resolve();
  }) as never);

  const internals = service as unknown as {
    assertReceivable(r: RequestWithType): Promise<void>;
    withTeamReceiver(
      r: RequestWithType,
      actor: Principal,
    ): Promise<RequestWithType>;
  };
  return {
    service,
    internals,
    prisma,
    updateMany,
    updates,
    events,
    sla,
    notifications,
  };
}

async function refused(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    return error as AppError;
  }
  throw new Error('expected a refusal');
}

const reasonOf = (error: AppError) =>
  (error.details as { reason: string }[] | undefined)?.[0]?.reason;

describe('submit: who receives (plan §3.1)', () => {
  it('S4: a POOL type with a แผนก and members queues it', async () => {
    const { internals } = serviceWith(request());

    await expect(
      internals.assertReceivable(request()),
    ).resolves.toBeUndefined();
  });

  it('S4: a team of one manager and no members still queues it', async () => {
    const { internals } = serviceWith(request(), {
      members: [],
      manager: HEAD,
    });

    await expect(
      internals.assertReceivable(request()),
    ).resolves.toBeUndefined();
  });

  it('S4: an empty team with nobody to answer for it is refused', async () => {
    const { internals } = serviceWith(request(), {
      members: [],
      manager: null,
    });

    const error = await refused(internals.assertReceivable(request()));

    expect(error.code).toBe('VALIDATION_FAILED');
    expect(reasonOf(error)).toBe('team_empty');
  });

  it.each(['DIVISION', 'COMPANY', 'POSITION'])(
    'S4/D8: a %s is not a queue — name a receiver',
    async (kind) => {
      const { internals } = serviceWith(request(), { kind });

      expect(
        reasonOf(await refused(internals.assertReceivable(request()))),
      ).toBe('team_kind_needs_receiver');
    },
  );

  it('S5: an AUTO type that found nobody keeps the old "name a receiver" error', async () => {
    const row = request({
      requestType: { receiverUserId: null, receiveMode: 'AUTO' },
    });
    const { internals } = serviceWith(row);

    expect(reasonOf(await refused(internals.assertReceivable(row)))).toBe(
      'required',
    );
  });

  it('S6: neither a team nor a receiver is refused, naming both', async () => {
    const row = request({ receiverOrgUnitId: null });
    const { internals } = serviceWith(row);

    expect(reasonOf(await refused(internals.assertReceivable(row)))).toBe(
      'required_or_team',
    );
  });

  it('S2/D7: a receiver named beside a team must be in it', async () => {
    const row = request({ receiverUserId: STRANGER });
    const { internals } = serviceWith(row);

    expect(reasonOf(await refused(internals.assertReceivable(row)))).toBe(
      'not_in_team',
    );
  });

  it("S2/D7: the team's head counts as in it", async () => {
    const row = request({ receiverUserId: HEAD });
    const { internals } = serviceWith(row);

    await expect(internals.assertReceivable(row)).resolves.toBeUndefined();
  });

  it.each([
    ['the requester picked', null, 'คนนี้ยังไม่มีสิทธิ์รับงาน'],
    ['the type fixes', MEMBER, 'แจ้งผู้ดูแลระบบ'],
  ])(
    'refuses a receiver %s who cannot accept work (25 ธ.ค. 2569)',
    async (_who, fixed, says) => {
      const row = request({
        receiverUserId: MEMBER,
        requestType: { receiverUserId: fixed, receiveMode: 'POOL' },
      });
      const { internals } = serviceWith(row, { cannotWork: [MEMBER] });

      const error = await refused(internals.assertReceivable(row));

      expect(reasonOf(error)).toBe('no_permission');
      expect(error.message).toContain(says);
    },
  );

  it.each([
    ['skips a member who cannot accept work', [MEMBER], OTHER_MEMBER],
    ['falls to the head when no member can', [MEMBER, OTHER_MEMBER], HEAD],
    ['picks nobody when the head cannot', [MEMBER, OTHER_MEMBER, HEAD], null],
  ])('a type that picks %s', async (_what, cannotWork, expected) => {
    const row = request({
      status: 'draft',
      requestType: { receiverUserId: null, receiveMode: 'AUTO' },
    });
    const { internals } = serviceWith(row, { cannotWork });

    const picked = await internals.withTeamReceiver(row, member);

    expect(picked.receiverUserId).toBe(expected);
  });

  it("S1: a type's fixed receiver stands even outside the team", async () => {
    const row = request({
      receiverUserId: STRANGER,
      requestType: { receiverUserId: STRANGER, receiveMode: 'POOL' },
    });
    const { internals } = serviceWith(row);

    await expect(internals.assertReceivable(row)).resolves.toBeUndefined();
  });
});

describe('taking a request off the team queue (plan §3.2)', () => {
  it('a member takes it: named receiver, then received as usual', async () => {
    const { service, updateMany, updates, events, sla } =
      serviceWith(request());

    await service.receive('req-1', member);

    expect(updateMany[0]).toEqual({
      where: { id: 'req-1', status: 'submitted', receiverUserId: null },
      data: { receiverUserId: MEMBER, updatedBy: MEMBER },
    });
    expect(events.map((e) => e.type)).toEqual(['request.claimed', 'RECEIVED']);
    expect(updates[0]).toMatchObject({
      status: 'in_progress',
      assigneeUserId: MEMBER,
    });
    expect(sla.resume).toHaveBeenCalled();
  });

  it('a head over the team may take it too', async () => {
    const { service, updateMany } = serviceWith(request());

    await service.receive('req-1', head);

    expect(updateMany[0]).toMatchObject({ data: { receiverUserId: HEAD } });
  });

  it('the second of two at once gets 409 and changes nothing', async () => {
    const { service, updates } = serviceWith(request(), { taken: 0 });

    const error = await refused(service.receive('req-1', member));

    expect(error.code).toBe('CONFLICT');
    expect(updates).toHaveLength(0);
  });

  it('somebody outside the team cannot take it', async () => {
    const { service, updateMany } = serviceWith(request());

    expect((await refused(service.receive('req-1', stranger))).code).toBe(
      'FORBIDDEN',
    );
    expect(updateMany).toHaveLength(0);
  });

  it('once somebody is named, the rest of the team cannot take it', async () => {
    const { service } = serviceWith(request({ receiverUserId: OTHER_MEMBER }));

    expect((await refused(service.receive('req-1', member))).code).toBe(
      'FORBIDDEN',
    );
  });
});

describe('transfer by the head (plan §3.2, §3.3)', () => {
  it('queued: the chosen member becomes the receiver and still accepts it (D4)', async () => {
    const { service, updateMany, events, sla } = serviceWith(request());

    await service.transfer('req-1', { assignee_user_id: MEMBER }, head);

    expect(updateMany[0]).toEqual({
      where: {
        id: 'req-1',
        status: 'submitted',
        receiverUserId: null,
        assigneeUserId: null,
      },
      data: {
        receiverUserId: MEMBER,
        assigneeUserId: MEMBER,
        updatedBy: HEAD,
      },
    });
    expect(events[0]).toMatchObject({
      type: 'TRANSFERRED',
      data: { from: null, to: MEMBER, as: 'receiver' },
    });
    // D9: a RECEIVE type counts from the first รับ/มอบหมาย — this is one.
    expect(sla.resume).toHaveBeenCalled();
  });

  it('in progress: the chosen member is responsible, and accepts it first', async () => {
    const row = request({
      status: 'in_progress',
      receiverUserId: OTHER_MEMBER,
      assigneeUserId: OTHER_MEMBER,
      handoverAt: null,
    });
    const { service, updateMany } = serviceWith(row);

    await service.transfer('req-1', { assignee_user_id: MEMBER }, head);

    expect(updateMany[0]).toEqual({
      where: {
        id: 'req-1',
        status: 'in_progress',
        receiverUserId: OTHER_MEMBER,
        assigneeUserId: OTHER_MEMBER,
        handoverAt: null,
      },
      data: {
        assigneeUserId: MEMBER,
        handoverAt: expect.any(Date) as Date,
        handoverFromUserId: OTHER_MEMBER,
        handoverByUserId: HEAD,
        updatedBy: HEAD,
      },
    });
  });

  it('on hold: hands it over without restarting the paused clock', async () => {
    const row = request({ status: 'on_hold', receiverUserId: OTHER_MEMBER });
    const { service, sla } = serviceWith(row);

    await service.transfer('req-1', { assignee_user_id: MEMBER }, head);

    expect(sla.resume).not.toHaveBeenCalled();
  });

  it('is the head’s alone — a member cannot transfer', async () => {
    const { service } = serviceWith(request());

    expect(
      (
        await refused(
          service.transfer('req-1', { assignee_user_id: OTHER_MEMBER }, member),
        )
      ).code,
    ).toBe('FORBIDDEN');
  });

  it('only to somebody in the team', async () => {
    const { service } = serviceWith(request());

    const error = await refused(
      service.transfer('req-1', { assignee_user_id: STRANGER }, head),
    );

    expect(reasonOf(error)).toBe('not_in_team');
  });

  it('not to the person already holding it', async () => {
    const { service } = serviceWith(request({ receiverUserId: MEMBER }));

    expect(
      reasonOf(
        await refused(
          service.transfer('req-1', { assignee_user_id: MEMBER }, head),
        ),
      ),
    ).toBe('unchanged');
  });

  it.each(['pending_approval', 'completed', 'draft'])(
    'not while %s',
    async (status) => {
      const { service } = serviceWith(request({ status }));

      expect(
        (
          await refused(
            service.transfer('req-1', { assignee_user_id: MEMBER }, head),
          )
        ).code,
      ).toBe('REQ_STATE_INVALID');
    },
  );

  it('loses to a member who took it while the head was choosing', async () => {
    const { service } = serviceWith(request(), { taken: 0 });

    expect(
      (
        await refused(
          service.transfer('req-1', { assignee_user_id: MEMBER }, head),
        )
      ).code,
    ).toBe('CONFLICT');
  });

  it('a request sent to no team has no head to transfer it', async () => {
    const { service } = serviceWith(request({ receiverOrgUnitId: null }));

    expect(
      (
        await refused(
          service.transfer('req-1', { assignee_user_id: MEMBER }, head),
        )
      ).code,
    ).toBe('FORBIDDEN');
  });
});

describe('A1: assign before anyone received it hands over the receiver', () => {
  it('submitted: the new person becomes the receiver, who can then accept', async () => {
    const row = request({ receiverUserId: MEMBER });
    const { service, updates, events, sla } = serviceWith(row);

    await service.assign(
      'req-1',
      { assignee_user_id: OTHER_MEMBER },
      principal(MEMBER),
    );

    // The clock waits for them to accept, as on a v2 flow (25 ธ.ค. 2569).
    expect(sla.resume).not.toHaveBeenCalled();
    expect(updates[0]).toEqual({
      receiverUserId: OTHER_MEMBER,
      assigneeUserId: OTHER_MEMBER,
      updatedBy: MEMBER,
    });
    expect(events[0]).toMatchObject({
      type: 'HANDOVER',
      data: { from: MEMBER, to: OTHER_MEMBER },
    });
  });

  it('in progress: the new person is responsible, and accepts it first', async () => {
    const row = request({
      status: 'in_progress',
      receiverUserId: MEMBER,
      assigneeUserId: MEMBER,
    });
    const { service, updates } = serviceWith(row);

    await service.assign(
      'req-1',
      { assignee_user_id: OTHER_MEMBER },
      principal(MEMBER),
    );

    expect(updates[0]).toEqual({
      assigneeUserId: OTHER_MEMBER,
      handoverAt: expect.any(Date) as Date,
      handoverFromUserId: MEMBER,
      handoverByUserId: MEMBER,
      updatedBy: MEMBER,
    });
  });
});

describe('one person is responsible at a time (23 ธ.ค. 2569)', () => {
  /** Applies what the service wrote, as the database would. */
  const after = (row: RequestWithType, data: Record<string, unknown>) =>
    ({ ...row, ...data }) as RequestWithType;

  it('returned, resubmitted, transferred: the one who accepts holds it, not who had it before', async () => {
    // MEMBER worked it, returned it; the requester sent it again.
    let row = request({ receiverUserId: MEMBER, assigneeUserId: MEMBER });

    const moved = serviceWith(row);
    await moved.service.transfer(
      'req-1',
      { assignee_user_id: OTHER_MEMBER },
      head,
    );
    expect(moved.events[0]).toMatchObject({
      type: 'TRANSFERRED',
      data: { from: MEMBER, to: OTHER_MEMBER },
    });
    row = after(row, moved.updateMany[0].data as Record<string, unknown>);

    const accepted = serviceWith(row);
    await accepted.service.receive('req-1', principal(OTHER_MEMBER));
    expect(accepted.updates[0]).toMatchObject({
      status: 'in_progress',
      assigneeUserId: OTHER_MEMBER,
    });
  });

  it('accepting replaces a holder left over from before the rule', async () => {
    const row = request({
      receiverUserId: MEMBER,
      assigneeUserId: OTHER_MEMBER,
    });
    const { service, updates } = serviceWith(row);

    await service.receive('req-1', member);

    expect(updates[0]).toMatchObject({ assigneeUserId: MEMBER });
  });

  it('a step the flow gave the requester resumes with them', async () => {
    const row = request({
      receiverUserId: MEMBER,
      assigneeUserId: REQUESTER,
      flowVersionId: 'flow-1',
      flowVersion: { schemaVersion: 1 },
      currentStepCode: 'FIX',
    });
    const { service, updates } = serviceWith(row);

    await service.receive('req-1', member);

    expect(updates[0]).toMatchObject({ assigneeUserId: REQUESTER });
  });

  it('whoever handed it on can no longer move it', async () => {
    const row = request({
      status: 'in_progress',
      receiverUserId: MEMBER,
      assigneeUserId: OTHER_MEMBER,
    });
    const { service, updates } = serviceWith(row);

    for (const run of [
      () => service.assign('req-1', { assignee_user_id: STRANGER }, member),
      () =>
        service.hold(
          'req-1',
          { reason: 'รอของ', follow_up_date: '2099-01-15' },
          member,
        ),
      () =>
        service.returnToRequester('req-1', { note: 'ข้อมูลไม่ครบ' }, member),
    ]) {
      expect((await refused(run())).code).toBe('FORBIDDEN');
    }
    expect(updates).toHaveLength(0);
  });

  it('v2, before it is received: the new person is responsible and still accepts it', async () => {
    const row = request({
      receiverUserId: MEMBER,
      flowVersionId: 'flow-2',
      flowVersion: { schemaVersion: 2 },
      currentStepCode: 'WAIT',
    });
    const { service, updates } = serviceWith(row);

    await service.assign('req-1', { assignee_user_id: OTHER_MEMBER }, member);

    expect(updates[0]).toEqual({
      receiverUserId: OTHER_MEMBER,
      assigneeUserId: OTHER_MEMBER,
      updatedBy: MEMBER,
    });
  });

  it('v2, on a requester step: hands on the step, not the work', async () => {
    const row = request({
      status: 'returned',
      receiverUserId: MEMBER,
      assigneeUserId: MEMBER,
      stepHolderUserId: null,
      flowVersionId: 'flow-2',
      flowVersion: { schemaVersion: 2 },
      currentStepCode: 'FIX',
    });
    const { service, updates } = serviceWith(row);

    await service.assign(
      'req-1',
      { assignee_user_id: STRANGER },
      principal(REQUESTER),
    );

    expect(updates[0]).toEqual({
      stepHolderUserId: STRANGER,
      updatedBy: REQUESTER,
    });
  });

  describe('sending a returned request again', () => {
    const backToHolder = (
      service: RequestsService,
      row: RequestWithType,
    ): Promise<RequestWithType> =>
      (
        service as unknown as {
          backToHolder(
            r: RequestWithType,
            a: Principal,
          ): Promise<RequestWithType>;
        }
      ).backToHolder(row, principal(REQUESTER));

    const returned = (overrides: Record<string, unknown> = {}) =>
      request({
        status: 'returned',
        receiverUserId: MEMBER,
        assigneeUserId: STRANGER,
        ...overrides,
      });

    it('goes to whoever was responsible, even outside the team', async () => {
      const { service, internals, updates } = serviceWith(returned());

      const row = await backToHolder(service, returned());

      expect(updates[0]).toEqual({
        receiverUserId: STRANGER,
        updatedBy: REQUESTER,
      });
      // Placed there by the receiving side: not the requester's choice to refuse.
      await expect(internals.assertReceivable(row)).resolves.toBeUndefined();
    });

    it('is not refused for a type with a fixed receiver that handed it on', async () => {
      const row = returned({
        requestType: { receiverUserId: MEMBER, receiveMode: 'AUTO' },
      });
      const { service, internals } = serviceWith(row);

      await expect(
        internals.assertReceivable(await backToHolder(service, row)),
      ).resolves.toBeUndefined();
    });

    it('falls back to the receiver when that person has left', async () => {
      const row = returned({ assigneeUserId: 'u-suspended' });
      const { service, updates } = serviceWith(row);

      const next = await backToHolder(service, row);

      expect(updates[0]).toEqual({
        assigneeUserId: null,
        updatedBy: REQUESTER,
      });
      expect(next.receiverUserId).toBe(MEMBER);
    });

    it.each([
      ['a first submit', { status: 'draft' }],
      ['one person did both', { assigneeUserId: MEMBER }],
      ['a step held by the requester', { assigneeUserId: REQUESTER }],
      ['nobody was responsible yet', { assigneeUserId: null }],
    ])('writes nothing: %s', async (_why, overrides) => {
      const { service, updates } = serviceWith(returned(overrides));

      await backToHolder(service, returned(overrides));

      expect(updates).toHaveLength(0);
    });
  });

  it('losing a race to another move answers 409, not a silent overwrite', async () => {
    const row = request({
      status: 'in_progress',
      receiverUserId: MEMBER,
      assigneeUserId: MEMBER,
    });
    const { service, prisma } = serviceWith(row);
    prisma.request.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('gone', {
        code: 'P2025',
        clientVersion: 'x',
      }),
    );

    const error = await refused(
      service.assign('req-1', { assignee_user_id: OTHER_MEMBER }, member),
    );

    expect(error.code).toBe('CONFLICT');
    expect(prisma.request.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'req-1',
          status: 'in_progress',
          receiverUserId: MEMBER,
          assigneeUserId: MEMBER,
        },
      }),
    );
  });

  it('may still open what they handed on, and a stranger may not', async () => {
    const row = {
      ...request({ receiverUserId: STRANGER, assigneeUserId: STRANGER }),
      events: [
        { type: 'TRANSFERRED', moved: { from: { id: MEMBER }, to: null } },
      ],
    };
    const { service } = serviceWith(row);
    const asked = service as unknown as {
      visibleTo(r: unknown, a: Principal): Promise<boolean>;
      approvals: unknown;
      requests: { countWhere: jest.Mock };
      scopedWhere: jest.Mock;
    };
    asked.approvals = { coveringFor: () => Promise.resolve([]) };
    asked.requests.countWhere = jest.fn(() => Promise.resolve(0));
    asked.scopedWhere = jest.fn(() => ({}));

    await expect(asked.visibleTo(row, member)).resolves.toBe(true);
    await expect(asked.visibleTo(row, principal('u-nobody'))).resolves.toBe(
      false,
    );
  });
});

describe('assign to anybody in the company (23 ธ.ค. 2569)', () => {
  const SALES = 'ou-sales-team';
  const held = (overrides: Record<string, unknown> = {}) =>
    request({
      status: 'in_progress',
      receiverUserId: MEMBER,
      assigneeUserId: MEMBER,
      ...overrides,
    });

  it('outside the team: the receiving team follows the person, and the log says so', async () => {
    const { service, updates, events } = serviceWith(held(), {
      units: { [STRANGER]: SALES },
    });

    await service.assign(
      'req-1',
      { assignee_user_id: STRANGER, receiver_org_unit_id: SALES },
      member,
    );

    expect(updates[0]).toEqual({
      assigneeUserId: STRANGER,
      receiverOrgUnitId: SALES,
      handoverAt: expect.any(Date) as Date,
      handoverFromUserId: MEMBER,
      handoverByUserId: MEMBER,
      updatedBy: MEMBER,
    });
    expect(events[0]).toMatchObject({
      type: 'HANDOVER',
      data: {
        from: MEMBER,
        to: STRANGER,
        org_unit_from: TEAM,
        org_unit_to: SALES,
      },
    });
  });

  it('no team named: takes the unit the person sits in', async () => {
    const { service, updates } = serviceWith(held(), {
      units: { [STRANGER]: SALES },
    });

    await service.assign('req-1', { assignee_user_id: STRANGER }, member);

    expect(updates[0]).toMatchObject({ receiverOrgUnitId: SALES });
  });

  it('inside the team: the team stays as it was', async () => {
    const { service, updates } = serviceWith(held());

    await service.assign('req-1', { assignee_user_id: OTHER_MEMBER }, member);

    expect(updates[0]).not.toHaveProperty('receiverOrgUnitId');
  });

  it('a request sent to no team gets the team of whoever takes it', async () => {
    const { service, updates } = serviceWith(
      held({ receiverOrgUnitId: null }),
      { units: { [STRANGER]: SALES } },
    );

    await service.assign('req-1', { assignee_user_id: STRANGER }, member);

    expect(updates[0]).toMatchObject({ receiverOrgUnitId: SALES });
  });

  it('v2 work follows the same rule', async () => {
    const { service, updates } = serviceWith(
      held({
        flowVersionId: 'flow-2',
        flowVersion: { schemaVersion: 2 },
        currentStepCode: 'WORK',
      }),
      { units: { [STRANGER]: SALES } },
    );

    await service.assign('req-1', { assignee_user_id: STRANGER }, member);

    expect(updates[0]).toMatchObject({
      assigneeUserId: STRANGER,
      receiverOrgUnitId: SALES,
    });
  });

  it.each([
    ['the person already holding it', MEMBER, 'unchanged', {}],
    ['the requester', REQUESTER, 'requester', { members: [MEMBER, REQUESTER] }],
    [
      'somebody whose roles cannot do the work',
      OTHER_MEMBER,
      'no_permission',
      { cannotWork: [OTHER_MEMBER] },
    ],
  ])('refuses %s', async (_who, target, reason, setup) => {
    const { service, updates } = serviceWith(held(), setup);

    expect(
      reasonOf(
        await refused(
          service.assign('req-1', { assignee_user_id: target }, member),
        ),
      ),
    ).toBe(reason);
    expect(updates).toHaveLength(0);
  });

  it('refuses a person who is not in the team named with them', async () => {
    const { service } = serviceWith(held(), { units: { [STRANGER]: SALES } });

    expect(
      reasonOf(
        await refused(
          service.assign(
            'req-1',
            { assignee_user_id: STRANGER, receiver_org_unit_id: 'ou-hr' },
            member,
          ),
        ),
      ),
    ).toBe('not_in_team');
  });

  it.each(['draft', 'returned', 'pending_approval', 'completed', 'approved'])(
    'not while %s, when the work is not with the receiving side',
    async (status) => {
      const { service, updates } = serviceWith(held({ status }));

      expect(
        (
          await refused(
            service.assign('req-1', { assignee_user_id: OTHER_MEMBER }, member),
          )
        ).code,
      ).toBe('REQ_STATE_INVALID');
      expect(updates).toHaveLength(0);
    },
  );

  it('the head’s transfer still stays inside the team', async () => {
    const { service } = serviceWith(held(), { units: { [STRANGER]: SALES } });

    expect(
      reasonOf(
        await refused(
          service.transfer('req-1', { assignee_user_id: STRANGER }, head),
        ),
      ),
    ).toBe('not_in_team');
  });
});

describe('a return keeps who held it, whatever the reason (23 ธ.ค. 2569)', () => {
  it('neither the receiver, the responsible person nor the team is cleared', async () => {
    const { service, updates } = serviceWith(
      request({ status: 'in_progress', receiverUserId: MEMBER }),
    );

    await service.returnToRequester('req-1', { note: 'ข้อมูลไม่ครบ' }, member);

    expect(updates[0]).toEqual({
      status: 'returned',
      handoverAt: null,
      handoverFromUserId: null,
      handoverByUserId: null,
      holdUntil: null,
      updatedBy: MEMBER,
    });
  });

  it.each([
    ['returned', null],
    ['draft', MEMBER],
  ])('a type’s fixed receiver, on a %s request, is %s', (status, expected) => {
    const row = request({
      status,
      requestType: { receiverUserId: MEMBER, receiveMode: 'AUTO' },
    });
    const opened = (
      serviceWith(row).service as unknown as {
        withOpenReceiver(r: RequestWithType): RequestWithType;
      }
    ).withOpenReceiver(row);

    expect(opened.requestType.receiverUserId).toBe(expected);
  });
});

describe('the requester sends it to somebody else (23 ธ.ค. 2569)', () => {
  const SALES = 'ou-sales-team';
  const requester = principal(REQUESTER);
  const units = { [STRANGER]: SALES };

  it.each([
    ['nobody has accepted it', { status: 'submitted' }],
    ['it was returned', { status: 'returned', assigneeUserId: MEMBER }],
    [
      'the type fixes a receiver',
      {
        status: 'submitted',
        requestType: { receiverUserId: MEMBER, receiveMode: 'AUTO' },
      },
    ],
  ])('while %s', async (_when, overrides) => {
    const { service, updates, events, sla } = serviceWith(
      request({ receiverUserId: MEMBER, ...overrides }),
      { units },
    );

    await service.changeReceiver(
      'req-1',
      { receiver_user_id: STRANGER, note: 'ส่งผิดคน' },
      requester,
    );

    expect(updates[0]).toEqual({
      receiverUserId: STRANGER,
      // Responsible once they accept, as after a first submit.
      assigneeUserId: null,
      receiverOrgUnitId: SALES,
      updatedBy: REQUESTER,
    });
    expect(events[0]).toMatchObject({
      type: 'RECEIVER_CHANGED',
      data: {
        from: MEMBER,
        to: STRANGER,
        note: 'ส่งผิดคน',
        org_unit_from: TEAM,
        org_unit_to: SALES,
      },
    });
    // The receiving side has not responded: its clock is not touched.
    expect(sla.resume).not.toHaveBeenCalled();
    expect(sla.markResponded).not.toHaveBeenCalled();
  });

  it('out of a queue, to a person', async () => {
    const { service, updates, prisma } = serviceWith(request());

    await service.changeReceiver(
      'req-1',
      { receiver_user_id: MEMBER },
      requester,
    );

    expect(updates[0]).toMatchObject({
      receiverUserId: MEMBER,
      receiverOrgUnitId: TEAM,
    });
    // Conditional: a member taking it at this moment keeps it.
    expect(prisma.request.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'req-1',
          status: 'submitted',
          receiverUserId: null,
          assigneeUserId: null,
        },
      }),
    );
  });

  it('to a team alone: waits in its queue', async () => {
    const { service, updates } = serviceWith(
      request({ receiverUserId: MEMBER }),
    );

    await service.changeReceiver(
      'req-1',
      { receiver_org_unit_id: TEAM },
      requester,
    );

    expect(updates[0]).toMatchObject({
      receiverUserId: null,
      receiverOrgUnitId: TEAM,
    });
  });

  it('to a team alone, of a type that picks: goes to the member it picks', async () => {
    const { service, updates } = serviceWith(
      request({
        receiverUserId: STRANGER,
        requestType: { receiverUserId: null, receiveMode: 'AUTO' },
      }),
      { members: [OTHER_MEMBER] },
    );

    await service.changeReceiver(
      'req-1',
      { receiver_org_unit_id: TEAM },
      requester,
    );

    expect(updates[0]).toMatchObject({ receiverUserId: OTHER_MEMBER });
  });

  describe('a type that picks never picks (25 ธ.ค. 2569)', () => {
    const auto = { receiverUserId: null, receiveMode: 'AUTO' };
    const toTeam = { receiver_org_unit_id: TEAM };

    it('whoever had it, nor the requester', async () => {
      const { service, updates } = serviceWith(
        request({ receiverUserId: MEMBER, requestType: auto }),
        { members: [MEMBER, REQUESTER, OTHER_MEMBER] },
      );

      await service.changeReceiver('req-1', toTeam, requester);

      expect(updates[0]).toMatchObject({ receiverUserId: OTHER_MEMBER });
    });

    it('its head, when nobody else is left', async () => {
      const { service, updates } = serviceWith(
        request({ receiverUserId: MEMBER, requestType: auto }),
        { members: [MEMBER, REQUESTER] },
      );

      await service.changeReceiver('req-1', toTeam, requester);

      expect(updates[0]).toMatchObject({ receiverUserId: HEAD });
    });

    it.each([
      ['had it', HEAD],
      ['asked for it', REQUESTER],
    ])('a head who %s: refused, nothing written', async (_who, manager) => {
      const { service, updates, notifications } = serviceWith(
        request({ receiverUserId: HEAD, requestType: auto }),
        { members: [], manager },
      );

      expect(
        reasonOf(
          await refused(service.changeReceiver('req-1', toTeam, requester)),
        ),
      ).toBe('nobody_else');
      expect(updates).toHaveLength(0);
      expect(notifications.requestSentAway).not.toHaveBeenCalled();
    });

    it('them when a returned request is sent again', async () => {
      const row = request({ status: 'returned', requestType: auto });
      const { internals } = serviceWith(row, {
        members: [MEMBER, REQUESTER, OTHER_MEMBER],
        sentAwayFrom: MEMBER,
      });

      const picked = await internals.withTeamReceiver(row, requester);

      expect(picked.receiverUserId).toBe(OTHER_MEMBER);
    });

    it('a first submit is picked as before', async () => {
      const row = request({ status: 'draft', requestType: auto });
      const { internals } = serviceWith(row, {
        members: [MEMBER],
        sentAwayFrom: MEMBER,
      });

      const picked = await internals.withTeamReceiver(row, requester);

      expect(picked.receiverUserId).toBe(MEMBER);
    });
  });

  describe('whoever had it is told (25 ธ.ค. 2569)', () => {
    it.each([
      ['before accepting it', { status: 'submitted' }],
      ['after returning it', { status: 'returned', assigneeUserId: MEMBER }],
    ])('%s', async (_when, overrides) => {
      const { service, notifications } = serviceWith(
        request({ receiverUserId: MEMBER, ...overrides }),
        { units },
      );

      await service.changeReceiver(
        'req-1',
        { receiver_user_id: STRANGER, note: 'ส่งผิดคน' },
        requester,
      );

      expect(notifications.requestSentAway).toHaveBeenCalledTimes(1);
      expect(notifications.requestSentAway).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'req-1', companyId: OSD }),
        MEMBER,
        expect.objectContaining({ userId: REQUESTER }),
        'ส่งผิดคน',
      );
    });

    it('nobody, out of a queue', async () => {
      const { service, notifications } = serviceWith(request());

      await service.changeReceiver(
        'req-1',
        { receiver_user_id: MEMBER },
        requester,
      );

      expect(notifications.requestSentAway).not.toHaveBeenCalled();
    });

    it('a notice that fails does not undo the change', async () => {
      const { service, updates, notifications } = serviceWith(
        request({ receiverUserId: MEMBER }),
        { units },
      );
      notifications.requestSentAway.mockRejectedValueOnce(new Error('down'));

      await service.changeReceiver(
        'req-1',
        { receiver_user_id: STRANGER },
        requester,
      );

      expect(updates).toHaveLength(1);
    });
  });

  it('somebody placed in no unit leaves no team they are not in', async () => {
    const { service, updates } = serviceWith(
      request({ receiverUserId: MEMBER }),
    );

    await service.changeReceiver(
      'req-1',
      { receiver_user_id: STRANGER },
      requester,
    );

    expect(updates[0]).toMatchObject({ receiverOrgUnitId: null });
  });

  it.each([
    ['nobody and no team', {}, 'required_or_team'],
    ['themselves', { receiver_user_id: REQUESTER }, 'requester'],
    ['whoever has it already', { receiver_user_id: MEMBER }, 'unchanged'],
    [
      'somebody who cannot do the work',
      { receiver_user_id: OTHER_MEMBER },
      'no_permission',
    ],
  ])('refuses %s', async (_who, dto, reason) => {
    const { service, updates } = serviceWith(
      request({ receiverUserId: MEMBER }),
      {
        members: [MEMBER, OTHER_MEMBER, REQUESTER],
        cannotWork: [OTHER_MEMBER],
      },
    );

    expect(
      reasonOf(await refused(service.changeReceiver('req-1', dto, requester))),
    ).toBe(reason);
    expect(updates).toHaveLength(0);
  });

  it('refuses the queue it already waits in', async () => {
    const { service } = serviceWith(request());

    expect(
      reasonOf(
        await refused(
          service.changeReceiver(
            'req-1',
            { receiver_org_unit_id: TEAM },
            requester,
          ),
        ),
      ),
    ).toBe('unchanged');
  });

  it.each(['draft', 'in_progress', 'on_hold', 'pending_approval', 'completed'])(
    'not while %s',
    async (status) => {
      const { service, updates } = serviceWith(
        request({ status, receiverUserId: MEMBER }),
        { units },
      );

      expect(
        (
          await refused(
            service.changeReceiver(
              'req-1',
              { receiver_user_id: STRANGER },
              requester,
            ),
          )
        ).code,
      ).toBe('REQ_STATE_INVALID');
      expect(updates).toHaveLength(0);
    },
  );

  it('is the requester’s alone', async () => {
    const { service } = serviceWith(request({ receiverUserId: MEMBER }), {
      units,
    });

    for (const actor of [member, head, stranger]) {
      expect(
        (
          await refused(
            service.changeReceiver(
              'req-1',
              { receiver_user_id: OTHER_MEMBER },
              actor,
            ),
          )
        ).code,
      ).toBe('FORBIDDEN');
    }
  });
});
