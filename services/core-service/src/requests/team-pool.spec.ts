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
    permissions: ['request.read', 'request.complete', 'request.transfer'],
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
  /** What the conditional update reports — 0 is somebody else got there first. */
  taken?: number;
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
      isTeamMember: jest.fn((_c: string, _t: string, id: string) =>
        Promise.resolve(members.includes(id)),
      ),
      activeManagerOf: jest.fn(() =>
        Promise.resolve(setup.manager === undefined ? HEAD : setup.manager),
      ),
      unitKindOf: jest.fn(() =>
        Promise.resolve(setup.kind === undefined ? 'DEPARTMENT' : setup.kind),
      ),
      teamMemberIds: jest.fn(() => Promise.resolve(members)),
      openLoad: jest.fn(() => Promise.resolve(new Map())),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    sla as never,
    { requestHandedOver: jest.fn(() => Promise.resolve()) } as never,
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
  };
  return { service, internals, prisma, updateMany, updates, events, sla };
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

  it('in progress: the chosen member becomes the assignee', async () => {
    const row = request({
      status: 'in_progress',
      receiverUserId: OTHER_MEMBER,
      assigneeUserId: OTHER_MEMBER,
    });
    const { service, updateMany } = serviceWith(row);

    await service.transfer('req-1', { assignee_user_id: MEMBER }, head);

    expect(updateMany[0]).toEqual({
      where: {
        id: 'req-1',
        status: 'in_progress',
        receiverUserId: OTHER_MEMBER,
        assigneeUserId: OTHER_MEMBER,
      },
      data: { assigneeUserId: MEMBER, updatedBy: HEAD },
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
    const { service, updates, events } = serviceWith(row);

    await service.assign(
      'req-1',
      { assignee_user_id: OTHER_MEMBER },
      principal(MEMBER),
    );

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

  it('in progress: unchanged — the new person becomes the assignee', async () => {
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
      () => service.hold('req-1', { reason: 'รอของ' }, member),
      () =>
        service.returnToRequester(
          'req-1',
          { note: 'ข้อมูลไม่ครบ' } as never,
          member,
        ),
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
      }) as never,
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
    const { service } = serviceWith(row as never);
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
